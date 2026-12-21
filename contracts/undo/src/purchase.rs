//! Protected purchases: buyer protection for paying someone you don't know.
//!
//! The money waits in the contract until one of these happens:
//! - the buyer taps "I got it" (`confirm`): the seller is paid;
//! - the deadline passes with no dispute (`release`): the seller is paid,
//!   so a seller is never held hostage by a buyer who goes quiet;
//! - the seller refunds (`send_back`);
//! - the buyer reports a problem before the deadline (`dispute`), saying
//!   what went wrong; the seller can answer (`respond`); and the referee
//!   chosen at payment time reads both and decides who gets it (`settle`).
//!
//! There is no undo: once a seller can see the money is locked for them,
//! the buyer can't pull it away on their own.

use soroban_sdk::{contractevent, contractimpl, contracttype, token, Address, Env, String, Vec};

use crate::{
    bump, check_basics, deliver, get_payment, get_standing, load_payments, next_counter, pay_out,
    push_id, record_new, set_payment, set_standing, Error, Key, Kind, Payment, Returned, Status,
    Undo, UndoArgs, UndoClient, MAX_HOLD, MIN_HOLD,
};

/// Protected purchases can wait up to 30 days for the buyer to confirm.
pub const MAX_DEADLINE: u64 = 30 * 24 * 60 * 60;

/// Longest dispute note, in bytes.
pub const MAX_NOTE: u32 = 200;

/// Both sides of a dispute, for the referee to read.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DisputeNotes {
    /// What the buyer says went wrong.
    pub reason: String,
    pub opened_at: u64,
    /// The seller's answer. Empty until they reply.
    pub reply: String,
    pub replied_at: u64,
}

#[contractevent(topics = ["undo", "responded"])]
pub struct Responded {
    #[topic]
    pub to: Address,
    pub id: u64,
}

fn check_note(note: &String) -> Result<(), Error> {
    if note.is_empty() || note.len() > MAX_NOTE {
        return Err(Error::BadNote);
    }
    Ok(())
}

fn set_notes(env: &Env, id: u64, notes: &DisputeNotes) {
    let key = Key::Dispute(id);
    env.storage().persistent().set(&key, notes);
    bump(env, &key);
}

#[contractevent(topics = ["undo", "protected"])]
pub struct Protected {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
    pub amount: i128,
    pub deadline: u64,
}

#[contractevent(topics = ["undo", "confirmed"])]
pub struct Confirmed {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
}

#[contractevent(topics = ["undo", "disputed"])]
pub struct Disputed {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
}

#[contractevent(topics = ["undo", "settled"])]
pub struct Settled {
    #[topic]
    pub referee: Address,
    pub id: u64,
    pub to_seller: bool,
}

#[contractimpl]
impl Undo {
    /// Pay `to` for something they will deliver. The money waits until the
    /// buyer confirms, the `deadline` (seconds from now) passes, or `referee`
    /// settles a dispute.
    #[allow(clippy::too_many_arguments)]
    pub fn send_protected(
        env: Env,
        from: Address,
        to: Address,
        token: Address,
        amount: i128,
        deadline: u64,
        referee: Address,
        memo: String,
    ) -> Result<u64, Error> {
        from.require_auth();
        check_basics(&env, &from, &to, amount, &memo)?;
        if deadline < MIN_HOLD {
            return Err(Error::HoldTooShort);
        }
        if deadline > MAX_DEADLINE.max(MAX_HOLD) {
            return Err(Error::HoldTooLong);
        }
        if referee == from || referee == to {
            return Err(Error::BadReferee);
        }

        token::Client::new(&env, &token).transfer(&from, env.current_contract_address(), &amount);

        let now = env.ledger().timestamp();
        let id = next_counter(&env, Key::NextId);
        let p = Payment {
            id,
            from: from.clone(),
            to: to.clone(),
            token,
            amount,
            memo,
            created_at: now,
            release_at: now + deadline,
            status: Status::Held,
            instant: false,
            settled_at: 0,
            kind: Kind::Protected,
            referee: Some(referee.clone()),
        };
        record_new(&env, &p);
        push_id(&env, Key::Refereeing(referee), id);

        Protected {
            from,
            to,
            id,
            amount,
            deadline: p.release_at,
        }
        .publish(&env);
        Ok(id)
    }

    /// The buyer got what they paid for: pay the seller now.
    pub fn confirm(env: Env, id: u64) -> Result<(), Error> {
        let p = get_payment(&env, id)?;
        p.from.require_auth();
        if p.kind != Kind::Protected {
            return Err(Error::NotProtected);
        }
        if p.status != Status::Held {
            return Err(Error::NotHeld);
        }
        Confirmed {
            from: p.from.clone(),
            to: p.to.clone(),
            id,
        }
        .publish(&env);
        deliver(&env, p);
        Ok(())
    }

    /// The buyer reports a problem before the deadline. The money stays put
    /// until the referee settles it (or the seller refunds).
    pub fn dispute(env: Env, id: u64, reason: String) -> Result<(), Error> {
        let mut p = get_payment(&env, id)?;
        p.from.require_auth();
        check_note(&reason)?;
        if p.kind != Kind::Protected {
            return Err(Error::NotProtected);
        }
        if p.status != Status::Held {
            return Err(Error::NotHeld);
        }
        if env.ledger().timestamp() >= p.release_at {
            return Err(Error::WindowClosed);
        }
        p.status = Status::Disputed;
        set_payment(&env, &p);
        let now = env.ledger().timestamp();
        set_notes(
            &env,
            id,
            &DisputeNotes {
                reason,
                opened_at: now,
                reply: String::from_str(&env, ""),
                replied_at: 0,
            },
        );
        Disputed {
            from: p.from,
            to: p.to,
            id,
        }
        .publish(&env);
        Ok(())
    }

    /// The seller answers a dispute, for the referee to read. They can
    /// change their answer until the referee decides.
    pub fn respond(env: Env, id: u64, reply: String) -> Result<(), Error> {
        let p = get_payment(&env, id)?;
        p.to.require_auth();
        check_note(&reply)?;
        if p.status != Status::Disputed {
            return Err(Error::NotDisputed);
        }
        let mut notes = Self::dispute_notes(env.clone(), id).ok_or(Error::NotDisputed)?;
        notes.reply = reply;
        notes.replied_at = env.ledger().timestamp();
        set_notes(&env, id, &notes);
        Responded { to: p.to, id }.publish(&env);
        Ok(())
    }

    /// What each side said about a disputed purchase.
    pub fn dispute_notes(env: Env, id: u64) -> Option<DisputeNotes> {
        let key = Key::Dispute(id);
        let notes = env.storage().persistent().get::<Key, DisputeNotes>(&key);
        if notes.is_some() {
            bump(&env, &key);
        }
        notes
    }

    /// The referee decides a disputed purchase: pay the seller, or refund
    /// the buyer. A refund counts against the seller's standing.
    pub fn settle(env: Env, id: u64, to_seller: bool) -> Result<(), Error> {
        let mut p = get_payment(&env, id)?;
        let referee = p.referee.clone().ok_or(Error::NotProtected)?;
        referee.require_auth();
        if p.status != Status::Disputed {
            return Err(Error::NotDisputed);
        }

        if to_seller {
            deliver(&env, p);
        } else {
            pay_out(&env, &p, &p.from);
            p.status = Status::Refunded;
            p.settled_at = env.ledger().timestamp();
            set_payment(&env, &p);
            let mut standing = get_standing(&env, &p.to);
            standing.refunded += 1;
            set_standing(&env, &p.to, &standing);
            Returned {
                from: p.from,
                to: p.to,
                id,
            }
            .publish(&env);
        }
        Settled {
            referee,
            id,
            to_seller,
        }
        .publish(&env);
        Ok(())
    }

    /// Purchases this account is the referee for, newest first.
    pub fn refereeing(env: Env, referee: Address) -> Vec<Payment> {
        load_payments(&env, Key::Refereeing(referee))
    }
}
