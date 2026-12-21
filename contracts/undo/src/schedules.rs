//! Schedules: recurring payments, each instalment with its own undo window.
//!
//! The payer approves the contract to draw up to the schedule's total from
//! their account (a standard token allowance, set in the same transaction).
//! When an instalment falls due, anyone can call `run_schedule`: the
//! contract draws that one instalment and turns it into an ordinary Undo
//! payment, held for the schedule's window, so the payer can still cancel
//! a month they've already paid some other way.

use soroban_sdk::{contractevent, contractimpl, contracttype, token, Address, Env, String, Vec};

use crate::{
    bump, check_basics, load_ids, next_counter, push_id, send_timed, Error, Key, Undo, UndoArgs,
    UndoClient, MAX_HOLD, MIN_HOLD,
};

/// Shortest gap between instalments. A minute, so it can be shown live.
pub const MIN_EVERY: u64 = 60;
pub const MAX_INSTALMENTS: u32 = 120;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Schedule {
    pub id: u64,
    pub from: Address,
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    pub memo: String,
    /// Seconds between instalments.
    pub every: u64,
    /// Undo window for each instalment.
    pub hold: u64,
    /// When the next instalment is due.
    pub next_at: u64,
    /// Instalments still to come.
    pub left: u32,
    pub active: bool,
    /// Payment ids of instalments made so far, newest first.
    pub payments: Vec<u64>,
}

#[contractevent(topics = ["undo", "scheduled"])]
pub struct Scheduled {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub id: u64,
    pub amount: i128,
    pub every: u64,
    pub count: u32,
}

#[contractevent(topics = ["undo", "schedule_stopped"])]
pub struct ScheduleStopped {
    #[topic]
    pub id: u64,
}

fn get(env: &Env, id: u64) -> Result<Schedule, Error> {
    let key = Key::Schedule(id);
    let s = env
        .storage()
        .persistent()
        .get::<Key, Schedule>(&key)
        .ok_or(Error::NotFound)?;
    bump(env, &key);
    Ok(s)
}

fn put(env: &Env, s: &Schedule) {
    let key = Key::Schedule(s.id);
    env.storage().persistent().set(&key, s);
    bump(env, &key);
}

/// Allowance expiries are rounded to this many ledgers (about 5.7 hours).
const EXPIRY_STEP: u32 = 4096;

/// When the schedule's allowance should expire.
///
/// The payer's wallet signs the exact `approve` call, expiry included, when
/// the transaction is simulated, and it lands a few ledgers later. An expiry
/// worked out from "the current ledger" would differ between the two and the
/// signature wouldn't match. Rounding it to a coarse step keeps it the same.
/// Allowances can't outlive the network's maximum entry lifetime, so it is
/// capped there, rounded down the same way.
pub(crate) fn allowance_expiry(env: &Env, every: u64, count: u32) -> u32 {
    let now = env.ledger().sequence();
    let needed = ((every * count as u64) / 5).min(u32::MAX as u64) as u32 + crate::DAY_IN_LEDGERS;
    let wanted = now.saturating_add(needed).div_ceil(EXPIRY_STEP) * EXPIRY_STEP;
    let limit = (now + env.storage().max_ttl() - 1) / EXPIRY_STEP * EXPIRY_STEP;
    wanted.min(limit).max(now)
}

#[contractimpl]
impl Undo {
    /// Pay `to` `amount` every `every` seconds, `count` times, each payment
    /// held for `hold` seconds. The first instalment is due straight away.
    #[allow(clippy::too_many_arguments)]
    pub fn schedule(
        env: Env,
        from: Address,
        to: Address,
        token: Address,
        amount: i128,
        every: u64,
        count: u32,
        hold: u64,
        memo: String,
    ) -> Result<u64, Error> {
        from.require_auth();
        check_basics(&env, &from, &to, amount, &memo)?;
        if every < MIN_EVERY || count == 0 || count > MAX_INSTALMENTS {
            return Err(Error::BadSchedule);
        }
        if hold < MIN_HOLD {
            return Err(Error::HoldTooShort);
        }
        if hold > MAX_HOLD || hold >= every {
            // Each instalment must settle before the next one starts.
            return Err(Error::HoldTooLong);
        }

        // Let the contract draw the whole schedule, and no more.
        let total = amount * count as i128;
        let expiry = allowance_expiry(&env, every, count);
        token::Client::new(&env, &token).approve(
            &from,
            &env.current_contract_address(),
            &total,
            &expiry,
        );

        let id = next_counter(&env, Key::NextSchedule);
        let s = Schedule {
            id,
            from: from.clone(),
            to: to.clone(),
            token,
            amount,
            memo,
            every,
            hold,
            next_at: env.ledger().timestamp(),
            left: count,
            active: true,
            payments: Vec::new(&env),
        };
        put(&env, &s);
        push_id(&env, Key::SchedulesBy(from.clone()), id);
        Scheduled {
            from,
            to,
            id,
            amount,
            every,
            count,
        }
        .publish(&env);
        Ok(id)
    }

    /// Make the instalment that is due. Anyone may call this; the money can
    /// only go into an Undo payment from the payer to the payee.
    pub fn run_schedule(env: Env, id: u64) -> Result<u64, Error> {
        let mut s = get(&env, id)?;
        if !s.active || s.left == 0 {
            return Err(Error::ScheduleEnded);
        }
        let now = env.ledger().timestamp();
        if now < s.next_at {
            return Err(Error::NotDue);
        }

        let client = token::Client::new(&env, &s.token);
        let me = env.current_contract_address();
        let payment = send_timed(
            &env,
            &s.from,
            &s.to,
            &s.token,
            s.amount,
            s.hold,
            s.memo.clone(),
            |amount| client.transfer_from(&me, &s.from, &me, &amount),
            |amount| client.transfer_from(&me, &s.from, &s.to, &amount),
        )?;

        s.payments.push_front(payment);
        s.left -= 1;
        s.next_at += s.every;
        if s.left == 0 {
            s.active = false;
        }
        put(&env, &s);
        Ok(payment)
    }

    /// Stop a schedule. Instalments already made keep their own undo window.
    pub fn stop_schedule(env: Env, id: u64) -> Result<(), Error> {
        let mut s = get(&env, id)?;
        s.from.require_auth();
        if !s.active {
            return Err(Error::ScheduleEnded);
        }
        s.active = false;
        put(&env, &s);
        // Withdraw what's left of the allowance. A zero allowance needs no
        // expiry, and a fixed one keeps the signed call identical however
        // many ledgers pass before it lands.
        token::Client::new(&env, &s.token).approve(
            &s.from,
            &env.current_contract_address(),
            &0,
            &0,
        );
        ScheduleStopped { id }.publish(&env);
        Ok(())
    }

    pub fn schedule_info(env: Env, id: u64) -> Result<Schedule, Error> {
        get(&env, id)
    }

    /// Schedules set up by `from`, newest first.
    pub fn schedules_by(env: Env, from: Address) -> Vec<Schedule> {
        let mut out = Vec::new(&env);
        for id in load_ids(&env, &Key::SchedulesBy(from)).iter() {
            if let Some(s) = env
                .storage()
                .persistent()
                .get::<Key, Schedule>(&Key::Schedule(id))
            {
                out.push_back(s);
            }
        }
        out
    }
}
