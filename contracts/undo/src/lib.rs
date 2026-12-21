//! Undo: payments with a cancel window, on Stellar.
//!
//! A payment to someone new is held by this contract for a short window
//! chosen by the sender. Until the window closes the sender can take it
//! back; after it closes, anyone can release it to the recipient. Payments
//! to contacts the sender has marked as trusted skip the hold entirely.
//!
//! Around that core:
//! - protected purchases (`purchase.rs`): money waits until the buyer
//!   confirms delivery, with a referee for disputes;
//! - usernames (`names.rs`): pay `ada` instead of a G... address;
//! - requests (`requests.rs`): ask someone for money, or split a bill;
//! - schedules (`schedules.rs`): recurring payments, each with its own
//!   undo window.
//!
//! Every take-back is counted against the recipient, per distinct sender,
//! so a wallet can warn the next person before they pay an account that
//! many others have pulled money back from.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    String, Vec,
};

mod names;
mod purchase;
mod requests;
mod schedules;

pub use requests::{Request, RequestStatus};
pub use schedules::Schedule;

/// Shortest hold a sender can pick. Long enough to notice a typo.
pub const MIN_HOLD: u64 = 30;
/// Longest hold a sender can pick: seven days.
pub const MAX_HOLD: u64 = 7 * 24 * 60 * 60;
/// How many recent ids we keep per account for the activity views.
pub const HISTORY_LEN: u32 = 50;
/// Longest memo we store, in bytes.
pub const MAX_MEMO: u32 = 64;

// Ledgers close roughly every 5s. Keep data alive for about 30 days and
// top it up whenever it is touched within the last 7.
pub(crate) const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AmountNotPositive = 1,
    SelfPayment = 2,
    HoldTooShort = 3,
    HoldTooLong = 4,
    MemoTooLong = 5,
    NotFound = 6,
    NotHeld = 7,
    WindowClosed = 8,
    WindowOpen = 9,
    /// Protected purchases can't be undone; the buyer confirms or disputes.
    NotUndoable = 10,
    /// Only protected purchases can be confirmed or disputed.
    NotProtected = 11,
    /// The referee can't be the buyer or the seller.
    BadReferee = 12,
    NotDisputed = 13,
    /// Usernames are 3 to 20 characters: a to z, 0 to 9 and underscore.
    BadName = 14,
    NameTaken = 15,
    RequestClosed = 16,
    BadSchedule = 17,
    NotDue = 18,
    ScheduleEnded = 19,
    /// Dispute notes are 1 to 200 characters.
    BadNote = 20,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    /// Held by the contract.
    Held = 0,
    /// Delivered to the recipient.
    Delivered = 1,
    /// Taken back by the sender inside the window.
    Undone = 2,
    /// Sent back by the recipient ("this isn't mine", or a seller's refund).
    Returned = 3,
    /// The recipient couldn't hold the token, so it went back to the sender.
    Bounced = 4,
    /// A protected purchase the buyer has disputed; the referee decides.
    Disputed = 5,
    /// The referee gave a disputed purchase back to the buyer.
    Refunded = 6,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Kind {
    /// Held for a window the sender can undo in, then delivered.
    Timed = 0,
    /// Held until the buyer confirms delivery, the deadline passes, or the
    /// referee settles a dispute.
    Protected = 1,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub id: u64,
    pub from: Address,
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    pub memo: String,
    pub created_at: u64,
    /// When the hold ends (Timed), or the confirmation deadline (Protected).
    /// Equal to `created_at` for instant payments.
    pub release_at: u64,
    pub status: Status,
    /// True when the payment skipped the hold because `to` is trusted.
    pub instant: bool,
    /// When it was delivered, undone, sent back or refunded. Zero while held.
    pub settled_at: u64,
    pub kind: Kind,
    /// Who settles a dispute on a protected purchase.
    pub referee: Option<Address>,
}

/// What other people's money did when it was sent to an account.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Standing {
    /// Distinct senders who have ever paid this account through Undo.
    pub senders: u32,
    /// Distinct senders who took at least one payment back.
    pub undoers: u32,
    pub delivered: u32,
    pub undone: u32,
    /// Payments this account sent back itself. A good sign, not a bad one.
    pub returned: u32,
    /// Disputed purchases the referee refunded to the buyer.
    pub refunded: u32,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(crate) struct Pair {
    pub sent: u32,
    pub undone: u32,
}

#[contracttype]
#[derive(Clone)]
pub(crate) enum Key {
    NextId,
    Payment(u64),
    Trusted(Address, Address),
    Pair(Address, Address),
    Standing(Address),
    Outgoing(Address),
    Incoming(Address),
    // names.rs
    Name(String),
    NameOf(Address),
    // requests.rs
    NextRequest,
    Request(u64),
    RequestsFor(Address),
    RequestsBy(Address),
    // schedules.rs
    NextSchedule,
    Schedule(u64),
    SchedulesBy(Address),
    // purchase.rs
    Refereeing(Address),
    Dispute(u64),
}

#[contractevent(topics = ["undo", "held"])]
pub struct Held {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
    pub amount: i128,
    pub release_at: u64,
}

#[contractevent(topics = ["undo", "instant"])]
pub struct Instant {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
    pub amount: i128,
}

#[contractevent(topics = ["undo", "undone"])]
pub struct Undone {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
}

#[contractevent(topics = ["undo", "delivered"])]
pub struct Delivered {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
}

#[contractevent(topics = ["undo", "bounced"])]
pub struct Bounced {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
}

#[contractevent(topics = ["undo", "returned"])]
pub struct Returned {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
}

#[contractevent(topics = ["undo", "trust"])]
pub struct TrustChanged {
    #[topic]
    pub owner: Address,
    #[topic]
    pub contact: Address,
    pub trusted: bool,
}

#[contract]
pub struct Undo;

#[contractimpl]
impl Undo {
    /// Pay `to`. Trusted contacts are paid at once; anyone else's money is
    /// held for `hold` seconds, during which `from` can call `undo`.
    pub fn send(
        env: Env,
        from: Address,
        to: Address,
        token: Address,
        amount: i128,
        hold: u64,
        memo: String,
    ) -> Result<u64, Error> {
        from.require_auth();
        let client = token::Client::new(&env, &token);
        send_timed(
            &env,
            &from,
            &to,
            &token,
            amount,
            hold,
            memo,
            |amount| client.transfer(&from, env.current_contract_address(), &amount),
            |amount| client.transfer(&from, &to, &amount),
        )
    }

    /// Take a held payment back. Only the sender, only while the window is open.
    pub fn undo(env: Env, id: u64) -> Result<(), Error> {
        let mut p = get_payment(&env, id)?;
        p.from.require_auth();
        if p.kind != Kind::Timed {
            return Err(Error::NotUndoable);
        }
        if p.status != Status::Held {
            return Err(Error::NotHeld);
        }
        if env.ledger().timestamp() >= p.release_at {
            return Err(Error::WindowClosed);
        }

        pay_out(&env, &p, &p.from);
        p.status = Status::Undone;
        p.settled_at = env.ledger().timestamp();
        set_payment(&env, &p);

        let mut pair = get_pair(&env, &p.from, &p.to);
        let mut standing = get_standing(&env, &p.to);
        if pair.undone == 0 {
            standing.undoers += 1;
        }
        pair.undone += 1;
        standing.undone += 1;
        set_pair(&env, &p.from, &p.to, &pair);
        set_standing(&env, &p.to, &standing);

        Undone {
            from: p.from,
            to: p.to,
            id,
        }
        .publish(&env);
        Ok(())
    }

    /// Release a payment whose window (or confirmation deadline) has passed.
    /// Anyone may call this: the money can only ever go to the recipient. If
    /// the recipient can't hold the token (for example a Stellar account that
    /// hasn't opted in to USDC), the money goes back to the sender instead of
    /// being stuck.
    pub fn release(env: Env, id: u64) -> Result<(), Error> {
        let p = get_payment(&env, id)?;
        if p.status != Status::Held {
            return Err(Error::NotHeld);
        }
        if env.ledger().timestamp() < p.release_at {
            return Err(Error::WindowOpen);
        }
        deliver(&env, p);
        Ok(())
    }

    /// The recipient refuses a held payment and sends it straight back:
    /// "this isn't mine", or a seller refunding a purchase.
    pub fn send_back(env: Env, id: u64) -> Result<(), Error> {
        let mut p = get_payment(&env, id)?;
        p.to.require_auth();
        if p.status != Status::Held && p.status != Status::Disputed {
            return Err(Error::NotHeld);
        }

        pay_out(&env, &p, &p.from);
        p.status = Status::Returned;
        p.settled_at = env.ledger().timestamp();
        set_payment(&env, &p);

        let mut standing = get_standing(&env, &p.to);
        standing.returned += 1;
        set_standing(&env, &p.to, &standing);

        Returned {
            from: p.from,
            to: p.to,
            id,
        }
        .publish(&env);
        Ok(())
    }

    /// Mark `contact` as someone `owner` pays without a hold, or remove them.
    pub fn set_trusted(
        env: Env,
        owner: Address,
        contact: Address,
        trusted: bool,
    ) -> Result<(), Error> {
        owner.require_auth();
        if owner == contact {
            return Err(Error::SelfPayment);
        }
        let key = Key::Trusted(owner.clone(), contact.clone());
        if trusted {
            env.storage().persistent().set(&key, &true);
            bump(&env, &key);
        } else {
            env.storage().persistent().remove(&key);
        }
        TrustChanged {
            owner,
            contact,
            trusted,
        }
        .publish(&env);
        Ok(())
    }

    pub fn is_trusted(env: Env, owner: Address, contact: Address) -> bool {
        is_trusted(&env, &owner, &contact)
    }

    pub fn payment(env: Env, id: u64) -> Result<Payment, Error> {
        get_payment(&env, id)
    }

    /// The most recent payments sent by `owner`, newest first.
    pub fn outgoing(env: Env, owner: Address) -> Vec<Payment> {
        load_payments(&env, Key::Outgoing(owner))
    }

    /// The most recent payments sent to `owner`, newest first.
    pub fn incoming(env: Env, owner: Address) -> Vec<Payment> {
        load_payments(&env, Key::Incoming(owner))
    }

    pub fn standing(env: Env, account: Address) -> Standing {
        get_standing(&env, &account)
    }

    /// How many times `from` has paid `to`, and how many of those they undid.
    pub fn history_with(env: Env, from: Address, to: Address) -> (u32, u32) {
        let p = get_pair(&env, &from, &to);
        (p.sent, p.undone)
    }

    /// Number of payments ever created. Ids run from 1 to this value.
    pub fn count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get::<Key, u64>(&Key::NextId)
            .unwrap_or(1)
            - 1
    }

    pub fn limits(_env: Env) -> (u64, u64) {
        (MIN_HOLD, MAX_HOLD)
    }
}

// ---------------------------------------------------------------- helpers

pub(crate) fn is_trusted(env: &Env, owner: &Address, contact: &Address) -> bool {
    env.storage()
        .persistent()
        .get(&Key::Trusted(owner.clone(), contact.clone()))
        .unwrap_or(false)
}

pub(crate) fn check_basics(
    env: &Env,
    from: &Address,
    to: &Address,
    amount: i128,
    memo: &String,
) -> Result<(), Error> {
    let _ = env;
    if amount <= 0 {
        return Err(Error::AmountNotPositive);
    }
    if from == to {
        return Err(Error::SelfPayment);
    }
    if memo.len() > MAX_MEMO {
        return Err(Error::MemoTooLong);
    }
    Ok(())
}

/// Create a timed payment. `hold_funds` moves the money into the contract,
/// `pay_now` moves it straight to a trusted recipient; callers decide how
/// (a plain transfer, or a transfer from an allowance for schedules).
#[allow(clippy::too_many_arguments)]
pub(crate) fn send_timed(
    env: &Env,
    from: &Address,
    to: &Address,
    token: &Address,
    amount: i128,
    hold: u64,
    memo: String,
    hold_funds: impl FnOnce(i128),
    pay_now: impl FnOnce(i128),
) -> Result<u64, Error> {
    check_basics(env, from, to, amount, &memo)?;
    let instant = is_trusted(env, from, to);
    if !instant {
        if hold < MIN_HOLD {
            return Err(Error::HoldTooShort);
        }
        if hold > MAX_HOLD {
            return Err(Error::HoldTooLong);
        }
    }

    let now = env.ledger().timestamp();
    let id = next_id(env);
    if instant {
        pay_now(amount);
    } else {
        hold_funds(amount);
    }

    let payment = Payment {
        id,
        from: from.clone(),
        to: to.clone(),
        token: token.clone(),
        amount,
        memo,
        created_at: now,
        release_at: if instant { now } else { now + hold },
        status: if instant {
            Status::Delivered
        } else {
            Status::Held
        },
        instant,
        settled_at: if instant { now } else { 0 },
        kind: Kind::Timed,
        referee: None,
    };
    record_new(env, &payment);

    if instant {
        let mut standing = get_standing(env, to);
        standing.delivered += 1;
        set_standing(env, to, &standing);
        Instant {
            from: from.clone(),
            to: to.clone(),
            id,
            amount,
        }
        .publish(env);
    } else {
        Held {
            from: from.clone(),
            to: to.clone(),
            id,
            amount,
            release_at: payment.release_at,
        }
        .publish(env);
    }
    Ok(id)
}

/// Store a new payment, its place in both people's history, and count the
/// sender towards the recipient's standing the first time they pay them.
pub(crate) fn record_new(env: &Env, p: &Payment) {
    let mut pair = get_pair(env, &p.from, &p.to);
    if pair.sent == 0 {
        let mut standing = get_standing(env, &p.to);
        standing.senders += 1;
        set_standing(env, &p.to, &standing);
    }
    pair.sent += 1;
    set_pair(env, &p.from, &p.to, &pair);

    set_payment(env, p);
    push_id(env, Key::Outgoing(p.from.clone()), p.id);
    push_id(env, Key::Incoming(p.to.clone()), p.id);
}

/// Pay held money out of the contract to `who`.
pub(crate) fn pay_out(env: &Env, p: &Payment, who: &Address) {
    token::Client::new(env, &p.token).transfer(&env.current_contract_address(), who, &p.amount);
}

/// Hand a held payment to its recipient, or back to the sender if the
/// recipient can't hold the token.
pub(crate) fn deliver(env: &Env, mut p: Payment) {
    let client = token::Client::new(env, &p.token);
    let me = env.current_contract_address();
    let delivered = matches!(client.try_transfer(&me, &p.to, &p.amount), Ok(Ok(())));
    if !delivered {
        client.transfer(&me, &p.from, &p.amount);
    }

    p.status = if delivered {
        Status::Delivered
    } else {
        Status::Bounced
    };
    p.settled_at = env.ledger().timestamp();
    set_payment(env, &p);

    if delivered {
        let mut standing = get_standing(env, &p.to);
        standing.delivered += 1;
        set_standing(env, &p.to, &standing);
        Delivered {
            from: p.from,
            to: p.to,
            id: p.id,
        }
        .publish(env);
    } else {
        Bounced {
            from: p.from,
            to: p.to,
            id: p.id,
        }
        .publish(env);
    }
}

pub(crate) fn bump(env: &Env, key: &Key) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_BUMP);
}

pub(crate) fn next_counter(env: &Env, key: Key) -> u64 {
    let store = env.storage().instance();
    let id: u64 = store.get(&key).unwrap_or(1);
    store.set(&key, &(id + 1));
    store.extend_ttl(TTL_THRESHOLD, TTL_BUMP);
    id
}

fn next_id(env: &Env) -> u64 {
    next_counter(env, Key::NextId)
}

pub(crate) fn get_payment(env: &Env, id: u64) -> Result<Payment, Error> {
    let key = Key::Payment(id);
    let p = env
        .storage()
        .persistent()
        .get::<Key, Payment>(&key)
        .ok_or(Error::NotFound)?;
    bump(env, &key);
    Ok(p)
}

pub(crate) fn set_payment(env: &Env, p: &Payment) {
    let key = Key::Payment(p.id);
    env.storage().persistent().set(&key, p);
    bump(env, &key);
}

pub(crate) fn get_pair(env: &Env, from: &Address, to: &Address) -> Pair {
    env.storage()
        .persistent()
        .get(&Key::Pair(from.clone(), to.clone()))
        .unwrap_or_default()
}

pub(crate) fn set_pair(env: &Env, from: &Address, to: &Address, pair: &Pair) {
    let key = Key::Pair(from.clone(), to.clone());
    env.storage().persistent().set(&key, pair);
    bump(env, &key);
}

pub(crate) fn get_standing(env: &Env, account: &Address) -> Standing {
    env.storage()
        .persistent()
        .get(&Key::Standing(account.clone()))
        .unwrap_or_default()
}

pub(crate) fn set_standing(env: &Env, account: &Address, s: &Standing) {
    let key = Key::Standing(account.clone());
    env.storage().persistent().set(&key, s);
    bump(env, &key);
}

/// Prepend `id` to a list, keeping at most HISTORY_LEN entries.
pub(crate) fn push_id(env: &Env, key: Key, id: u64) {
    let mut ids: Vec<u64> = env
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| Vec::new(env));
    ids.push_front(id);
    while ids.len() > HISTORY_LEN {
        ids.pop_back();
    }
    env.storage().persistent().set(&key, &ids);
    bump(env, &key);
}

pub(crate) fn load_ids(env: &Env, key: &Key) -> Vec<u64> {
    env.storage()
        .persistent()
        .get(key)
        .unwrap_or_else(|| Vec::new(env))
}

pub(crate) fn load_payments(env: &Env, key: Key) -> Vec<Payment> {
    let mut out = Vec::new(env);
    for id in load_ids(env, &key).iter() {
        if let Some(p) = env
            .storage()
            .persistent()
            .get::<Key, Payment>(&Key::Payment(id))
        {
            out.push_back(p);
        }
    }
    out
}

#[cfg(test)]
mod test;
