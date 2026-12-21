#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Env, String,
};

struct Setup<'a> {
    env: Env,
    sac: soroban_sdk::testutils::StellarAssetContract,
    undo: UndoClient<'a>,
    token: TokenClient<'a>,
    alice: Address,
    bob: Address,
    carol: Address,
    mallory: Address,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);

    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin);
    let token = TokenClient::new(&env, &sac.address());
    let minter = StellarAssetClient::new(&env, &sac.address());

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let carol = Address::generate(&env);
    let mallory = Address::generate(&env);
    for a in [&alice, &bob, &carol] {
        minter.mint(a, &10_000);
    }

    let id = env.register(Undo, ());
    let undo = UndoClient::new(&env, &id);
    Setup {
        env,
        sac,
        undo,
        token,
        alice,
        bob,
        carol,
        mallory,
    }
}

fn memo(env: &Env, s: &str) -> String {
    String::from_str(env, s)
}

fn advance(env: &Env, secs: u64) {
    let t = env.ledger().timestamp();
    env.ledger().set_timestamp(t + secs);
}

#[test]
fn held_payment_waits_then_releases() {
    let s = setup();
    let id = s.undo.send(
        &s.alice,
        &s.bob,
        &s.token.address,
        &500,
        &600,
        &memo(&s.env, "rent"),
    );
    assert_eq!(id, 1);

    let p = s.undo.payment(&id);
    assert_eq!(p.status, Status::Held);
    assert_eq!(p.release_at, 1_000_600);
    assert!(!p.instant);
    assert_eq!(s.token.balance(&s.alice), 9_500);
    assert_eq!(s.token.balance(&s.bob), 10_000);
    assert_eq!(s.token.balance(&s.undo.address), 500);

    // Too early to release.
    assert_eq!(s.undo.try_release(&id), Err(Ok(Error::WindowOpen)));

    advance(&s.env, 600);
    s.undo.release(&id);
    assert_eq!(s.undo.payment(&id).status, Status::Delivered);
    assert_eq!(s.undo.payment(&id).settled_at, 1_000_600);
    assert_eq!(s.token.balance(&s.bob), 10_500);
    assert_eq!(s.token.balance(&s.undo.address), 0);

    let st = s.undo.standing(&s.bob);
    assert_eq!(st.senders, 1);
    assert_eq!(st.delivered, 1);
    assert_eq!(st.undone, 0);

    // Can't release twice.
    assert_eq!(s.undo.try_release(&id), Err(Ok(Error::NotHeld)));
}

#[test]
fn sender_can_undo_inside_window_only() {
    let s = setup();
    let id = s.undo.send(
        &s.alice,
        &s.mallory,
        &s.token.address,
        &700,
        &60,
        &memo(&s.env, ""),
    );

    assert_eq!(s.undo.payment(&id).settled_at, 0);
    advance(&s.env, 59);
    s.undo.undo(&id);
    assert_eq!(s.undo.payment(&id).status, Status::Undone);
    assert_eq!(s.undo.payment(&id).settled_at, 1_000_059);
    assert_eq!(s.token.balance(&s.alice), 10_000);
    assert_eq!(s.token.balance(&s.mallory), 0);

    // Second payment: window passes, undo refused.
    let id2 = s.undo.send(
        &s.alice,
        &s.mallory,
        &s.token.address,
        &10,
        &60,
        &memo(&s.env, ""),
    );
    advance(&s.env, 60);
    assert_eq!(s.undo.try_undo(&id2), Err(Ok(Error::WindowClosed)));

    // Undone payments can't be released or undone again.
    assert_eq!(s.undo.try_release(&id), Err(Ok(Error::NotHeld)));
    assert_eq!(s.undo.try_undo(&id), Err(Ok(Error::NotHeld)));
}

#[test]
fn undo_requires_the_sender() {
    let s = setup();
    let id = s.undo.send(
        &s.alice,
        &s.bob,
        &s.token.address,
        &100,
        &60,
        &memo(&s.env, ""),
    );
    s.undo.undo(&id);
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.alice);
}

#[test]
fn trusted_contacts_are_paid_instantly() {
    let s = setup();
    s.undo.set_trusted(&s.alice, &s.bob, &true);
    assert!(s.undo.is_trusted(&s.alice, &s.bob));
    // Trust is one-way.
    assert!(!s.undo.is_trusted(&s.bob, &s.alice));

    // Hold is ignored for trusted contacts, even 0.
    let id = s.undo.send(
        &s.alice,
        &s.bob,
        &s.token.address,
        &250,
        &0,
        &memo(&s.env, "mum"),
    );
    let p = s.undo.payment(&id);
    assert!(p.instant);
    assert_eq!(p.status, Status::Delivered);
    assert_eq!(s.token.balance(&s.bob), 10_250);
    assert_eq!(s.token.balance(&s.undo.address), 0);
    assert_eq!(s.undo.try_undo(&id), Err(Ok(Error::NotHeld)));

    s.undo.set_trusted(&s.alice, &s.bob, &false);
    assert!(!s.undo.is_trusted(&s.alice, &s.bob));
    assert_eq!(
        s.undo.try_send(
            &s.alice,
            &s.bob,
            &s.token.address,
            &1,
            &0,
            &memo(&s.env, "")
        ),
        Err(Ok(Error::HoldTooShort))
    );
}

#[test]
fn recipient_can_send_back() {
    let s = setup();
    let id = s.undo.send(
        &s.alice,
        &s.bob,
        &s.token.address,
        &300,
        &3600,
        &memo(&s.env, ""),
    );
    s.undo.send_back(&id);
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.bob);
    assert_eq!(s.undo.payment(&id).status, Status::Returned);
    assert_eq!(s.token.balance(&s.alice), 10_000);

    let st = s.undo.standing(&s.bob);
    assert_eq!(st.returned, 1);
    assert_eq!(st.undoers, 0);
}

#[test]
fn standing_counts_distinct_undoers() {
    let s = setup();
    for sender in [&s.alice, &s.bob, &s.carol] {
        let id = s.undo.send(
            sender,
            &s.mallory,
            &s.token.address,
            &50,
            &60,
            &memo(&s.env, ""),
        );
        s.undo.undo(&id);
    }
    // Alice undoes a second time: still one distinct undoer from her.
    let id = s.undo.send(
        &s.alice,
        &s.mallory,
        &s.token.address,
        &50,
        &60,
        &memo(&s.env, ""),
    );
    s.undo.undo(&id);

    let st = s.undo.standing(&s.mallory);
    assert_eq!(st.senders, 3);
    assert_eq!(st.undoers, 3);
    assert_eq!(st.undone, 4);
    assert_eq!(st.delivered, 0);
    assert_eq!(s.undo.history_with(&s.alice, &s.mallory), (2, 2));
}

#[test]
fn input_checks() {
    let s = setup();
    let t = &s.token.address;
    let m = memo(&s.env, "");
    assert_eq!(
        s.undo.try_send(&s.alice, &s.bob, t, &0, &60, &m),
        Err(Ok(Error::AmountNotPositive))
    );
    assert_eq!(
        s.undo.try_send(&s.alice, &s.alice, t, &1, &60, &m),
        Err(Ok(Error::SelfPayment))
    );
    assert_eq!(
        s.undo.try_send(&s.alice, &s.bob, t, &1, &29, &m),
        Err(Ok(Error::HoldTooShort))
    );
    assert_eq!(
        s.undo
            .try_send(&s.alice, &s.bob, t, &1, &(MAX_HOLD + 1), &m),
        Err(Ok(Error::HoldTooLong))
    );
    let long = memo(
        &s.env,
        "this memo is far too long to be stored on chain by the contract!!",
    );
    assert_eq!(
        s.undo.try_send(&s.alice, &s.bob, t, &1, &60, &long),
        Err(Ok(Error::MemoTooLong))
    );
    assert_eq!(s.undo.try_payment(&99), Err(Ok(Error::NotFound)));
    assert_eq!(
        s.undo.try_set_trusted(&s.alice, &s.alice, &true),
        Err(Ok(Error::SelfPayment))
    );
}

#[test]
fn history_is_newest_first_and_capped() {
    let s = setup();
    let m = memo(&s.env, "");
    for _ in 0..(HISTORY_LEN + 5) {
        s.undo.send(&s.alice, &s.bob, &s.token.address, &1, &60, &m);
    }
    let out = s.undo.outgoing(&s.alice);
    assert_eq!(out.len(), HISTORY_LEN);
    assert_eq!(out.get(0).unwrap().id, (HISTORY_LEN + 5) as u64);
    let inc = s.undo.incoming(&s.bob);
    assert_eq!(inc.len(), HISTORY_LEN);
    assert_eq!(s.undo.incoming(&s.carol).len(), 0);
    assert_eq!(s.undo.count(), (HISTORY_LEN + 5) as u64);
}

#[test]
fn emits_events() {
    let s = setup();
    s.undo.send(
        &s.alice,
        &s.bob,
        &s.token.address,
        &5,
        &60,
        &memo(&s.env, ""),
    );
    // The token transfer event plus our own "held" event.
    assert!(s.env.events().all().events().len() >= 2);
}

#[test]
fn undeliverable_payment_goes_back_to_sender() {
    let s = setup();
    let minter = StellarAssetClient::new(&s.env, &s.token.address);
    let id = s.undo.send(
        &s.alice,
        &s.bob,
        &s.token.address,
        &400,
        &60,
        &memo(&s.env, ""),
    );
    // Bob loses the ability to hold this token while the payment waits.
    s.sac
        .issuer()
        .set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
    minter.set_authorized(&s.bob, &false);
    advance(&s.env, 60);
    s.undo.release(&id);

    let p = s.undo.payment(&id);
    assert_eq!(p.status, Status::Bounced);
    assert_eq!(s.token.balance(&s.alice), 10_000);
    assert_eq!(s.token.balance(&s.undo.address), 0);
    assert_eq!(s.undo.standing(&s.bob).delivered, 0);
}
