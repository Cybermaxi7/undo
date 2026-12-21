//! Requests: ask someone for money, or split a bill between several people.
//!
//! A request is just a note on the chain ("Ada asks Tunde for 20 USDC for
//! dinner"). Paying it makes an ordinary Undo payment, so the payer still
//! gets their undo window (or pays instantly if they trust the requester).

use soroban_sdk::{contractevent, contractimpl, contracttype, token, Address, Env, String, Vec};

use crate::{
    bump, check_basics, load_ids, next_counter, push_id, send_timed, Error, Key, Undo, UndoArgs,
    UndoClient,
};

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RequestStatus {
    Open = 0,
    Paid = 1,
    Declined = 2,
    Cancelled = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Request {
    pub id: u64,
    /// Who is asking to be paid.
    pub requester: Address,
    /// Who is being asked.
    pub payer: Address,
    pub token: Address,
    pub amount: i128,
    pub memo: String,
    pub created_at: u64,
    pub status: RequestStatus,
    /// The payment that settled it, once paid.
    pub payment: u64,
}

#[contractevent(topics = ["undo", "request"])]
pub struct Requested {
    #[topic]
    pub requester: Address,
    #[topic]
    pub payer: Address,
    pub id: u64,
    pub amount: i128,
}

#[contractevent(topics = ["undo", "request_closed"])]
pub struct RequestClosed {
    #[topic]
    pub id: u64,
    pub status: RequestStatus,
}

fn get(env: &Env, id: u64) -> Result<Request, Error> {
    let key = Key::Request(id);
    let r = env
        .storage()
        .persistent()
        .get::<Key, Request>(&key)
        .ok_or(Error::NotFound)?;
    bump(env, &key);
    Ok(r)
}

fn put(env: &Env, r: &Request) {
    let key = Key::Request(r.id);
    env.storage().persistent().set(&key, r);
    bump(env, &key);
}

fn load(env: &Env, key: Key) -> Vec<Request> {
    let mut out = Vec::new(env);
    for id in load_ids(env, &key).iter() {
        if let Some(r) = env
            .storage()
            .persistent()
            .get::<Key, Request>(&Key::Request(id))
        {
            out.push_back(r);
        }
    }
    out
}

#[contractimpl]
impl Undo {
    /// Ask `payer` for `amount` of `token`. To split a bill, make one
    /// request per person.
    pub fn request(
        env: Env,
        requester: Address,
        payer: Address,
        token: Address,
        amount: i128,
        memo: String,
    ) -> Result<u64, Error> {
        requester.require_auth();
        check_basics(&env, &requester, &payer, amount, &memo)?;
        let id = next_counter(&env, Key::NextRequest);
        let r = Request {
            id,
            requester: requester.clone(),
            payer: payer.clone(),
            token,
            amount,
            memo,
            created_at: env.ledger().timestamp(),
            status: RequestStatus::Open,
            payment: 0,
        };
        put(&env, &r);
        push_id(&env, Key::RequestsFor(payer.clone()), id);
        push_id(&env, Key::RequestsBy(requester.clone()), id);
        Requested {
            requester,
            payer,
            id,
            amount,
        }
        .publish(&env);
        Ok(id)
    }

    /// Pay an open request with an ordinary Undo payment (held for `hold`
    /// seconds, or instant if the payer trusts the requester).
    pub fn pay_request(env: Env, id: u64, hold: u64) -> Result<u64, Error> {
        let mut r = get(&env, id)?;
        r.payer.require_auth();
        if r.status != RequestStatus::Open {
            return Err(Error::RequestClosed);
        }
        let client = token::Client::new(&env, &r.token);
        let payment = send_timed(
            &env,
            &r.payer,
            &r.requester,
            &r.token,
            r.amount,
            hold,
            r.memo.clone(),
            |amount| client.transfer(&r.payer, env.current_contract_address(), &amount),
            |amount| client.transfer(&r.payer, &r.requester, &amount),
        )?;
        r.status = RequestStatus::Paid;
        r.payment = payment;
        put(&env, &r);
        RequestClosed {
            id,
            status: r.status,
        }
        .publish(&env);
        Ok(payment)
    }

    /// The payer says no.
    pub fn decline_request(env: Env, id: u64) -> Result<(), Error> {
        let mut r = get(&env, id)?;
        r.payer.require_auth();
        close(&env, &mut r, RequestStatus::Declined)
    }

    /// The requester takes the request back.
    pub fn cancel_request(env: Env, id: u64) -> Result<(), Error> {
        let mut r = get(&env, id)?;
        r.requester.require_auth();
        close(&env, &mut r, RequestStatus::Cancelled)
    }

    /// Requests sent to `payer`, newest first.
    pub fn requests_for(env: Env, payer: Address) -> Vec<Request> {
        load(&env, Key::RequestsFor(payer))
    }

    /// Requests made by `requester`, newest first.
    pub fn requests_by(env: Env, requester: Address) -> Vec<Request> {
        load(&env, Key::RequestsBy(requester))
    }
}

fn close(env: &Env, r: &mut Request, status: RequestStatus) -> Result<(), Error> {
    if r.status != RequestStatus::Open {
        return Err(Error::RequestClosed);
    }
    r.status = status;
    put(env, r);
    RequestClosed { id: r.id, status }.publish(env);
    Ok(())
}
