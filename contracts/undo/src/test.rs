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

// ------------------------------------------------------------------ names

#[test]
fn usernames_resolve_and_move() {
    let s = setup();
    let ada = String::from_str(&s.env, "ada_shoes");
    s.undo.set_name(&s.alice, &ada);
    assert_eq!(s.undo.resolve(&ada), Some(s.alice.clone()));
    assert_eq!(s.undo.name_of(&s.alice), Some(ada.clone()));

    // Taken by someone else.
    assert_eq!(s.undo.try_set_name(&s.bob, &ada), Err(Ok(Error::NameTaken)));

    // Changing name frees the old one.
    let new = String::from_str(&s.env, "ada2");
    s.undo.set_name(&s.alice, &new);
    assert_eq!(s.undo.resolve(&ada), None);
    assert_eq!(s.undo.resolve(&new), Some(s.alice.clone()));
    s.undo.set_name(&s.bob, &ada);
    assert_eq!(s.undo.resolve(&ada), Some(s.bob.clone()));
}

#[test]
fn usernames_are_checked() {
    let s = setup();
    for bad in [
        "ab",
        "Ada",
        "ada shoes",
        "ada-shoes",
        "a_name_that_is_far_too_long",
    ] {
        assert_eq!(
            s.undo
                .try_set_name(&s.alice, &String::from_str(&s.env, bad)),
            Err(Ok(Error::BadName)),
            "{bad} should be refused"
        );
    }
}

// --------------------------------------------------------------- requests

#[test]
fn requests_can_be_paid_with_an_undo_window() {
    let s = setup();
    let memo = String::from_str(&s.env, "Dinner");
    let rid = s
        .undo
        .request(&s.bob, &s.alice, &s.token.address, &200, &memo);
    let open = s.undo.requests_for(&s.alice);
    assert_eq!(open.len(), 1);
    assert_eq!(open.get(0).unwrap().status, RequestStatus::Open);
    assert_eq!(s.undo.requests_by(&s.bob).len(), 1);

    let pid = s.undo.pay_request(&rid, &60);
    let r = s.undo.requests_for(&s.alice).get(0).unwrap();
    assert_eq!(r.status, RequestStatus::Paid);
    assert_eq!(r.payment, pid);
    let p = s.undo.payment(&pid);
    assert_eq!(p.status, Status::Held);
    assert_eq!(p.to, s.bob);
    assert_eq!(p.memo, memo);

    // Already paid.
    assert_eq!(
        s.undo.try_pay_request(&rid, &60),
        Err(Ok(Error::RequestClosed))
    );
}

#[test]
fn requests_can_be_declined_or_cancelled() {
    let s = setup();
    let m = memo(&s.env, "");
    let a = s.undo.request(&s.bob, &s.alice, &s.token.address, &5, &m);
    let b = s.undo.request(&s.bob, &s.carol, &s.token.address, &5, &m);
    s.undo.decline_request(&a);
    s.undo.cancel_request(&b);
    assert_eq!(
        s.undo.requests_by(&s.bob).get(0).unwrap().status,
        RequestStatus::Cancelled
    );
    assert_eq!(
        s.undo.requests_by(&s.bob).get(1).unwrap().status,
        RequestStatus::Declined
    );
    assert_eq!(
        s.undo.try_pay_request(&a, &60),
        Err(Ok(Error::RequestClosed))
    );
}

// -------------------------------------------------------------- purchases

#[test]
fn protected_purchase_confirmed_by_buyer() {
    let s = setup();
    let id = s.undo.send_protected(
        &s.alice,
        &s.bob,
        &s.token.address,
        &1_000,
        &(3 * 86_400),
        &s.carol,
        &memo(&s.env, "Shoes"),
    );
    let p = s.undo.payment(&id);
    assert_eq!(p.kind, Kind::Protected);
    assert_eq!(p.referee, Some(s.carol.clone()));
    assert_eq!(s.token.balance(&s.undo.address), 1_000);
    // No undo on a purchase.
    assert_eq!(s.undo.try_undo(&id), Err(Ok(Error::NotUndoable)));
    // The seller can't release it early.
    assert_eq!(s.undo.try_release(&id), Err(Ok(Error::WindowOpen)));

    s.undo.confirm(&id);
    assert_eq!(s.undo.payment(&id).status, Status::Delivered);
    assert_eq!(s.token.balance(&s.bob), 11_000);
    assert_eq!(s.undo.refereeing(&s.carol).len(), 1);
}

#[test]
fn protected_purchase_pays_seller_after_deadline() {
    let s = setup();
    let id = s.undo.send_protected(
        &s.alice,
        &s.bob,
        &s.token.address,
        &700,
        &600,
        &s.carol,
        &memo(&s.env, ""),
    );
    advance(&s.env, 600);
    assert_eq!(
        s.undo.try_dispute(&id, &memo(&s.env, "never came")),
        Err(Ok(Error::WindowClosed))
    );
    s.undo.release(&id);
    assert_eq!(s.undo.payment(&id).status, Status::Delivered);
    assert_eq!(s.token.balance(&s.bob), 10_700);
}

#[test]
fn disputed_purchase_is_settled_by_referee() {
    let s = setup();
    let m = memo(&s.env, "");
    let a = s
        .undo
        .send_protected(&s.alice, &s.bob, &s.token.address, &300, &600, &s.carol, &m);
    let b = s
        .undo
        .send_protected(&s.alice, &s.bob, &s.token.address, &200, &600, &s.carol, &m);
    s.undo.dispute(
        &a,
        &memo(&s.env, "Paid Monday, no shoes, seller stopped replying"),
    );
    s.undo.dispute(&b, &memo(&s.env, "Wrong size"));
    assert_eq!(s.undo.payment(&a).status, Status::Disputed);
    // Disputed money doesn't release on the deadline.
    advance(&s.env, 700);
    assert_eq!(s.undo.try_release(&a), Err(Ok(Error::NotHeld)));

    s.undo.settle(&a, &false);
    let auths = s.env.auths();
    assert_eq!(auths[0].0, s.carol);
    assert_eq!(s.undo.payment(&a).status, Status::Refunded);
    s.undo.settle(&b, &true);
    assert_eq!(s.undo.payment(&b).status, Status::Delivered);

    assert_eq!(s.token.balance(&s.alice), 10_000 - 200);
    assert_eq!(s.token.balance(&s.bob), 10_200);
    assert_eq!(s.undo.standing(&s.bob).refunded, 1);
    assert_eq!(s.undo.try_settle(&a, &true), Err(Ok(Error::NotDisputed)));
}

#[test]
fn seller_can_refund_a_purchase_and_referee_must_be_a_third_party() {
    let s = setup();
    let m = memo(&s.env, "");
    assert_eq!(
        s.undo
            .try_send_protected(&s.alice, &s.bob, &s.token.address, &1, &600, &s.bob, &m),
        Err(Ok(Error::BadReferee))
    );
    let id = s
        .undo
        .send_protected(&s.alice, &s.bob, &s.token.address, &50, &600, &s.carol, &m);
    s.undo.dispute(&id, &memo(&s.env, "Changed my mind"));
    s.undo.send_back(&id);
    assert_eq!(s.undo.payment(&id).status, Status::Returned);
    assert_eq!(s.token.balance(&s.alice), 10_000);
    // Confirm only applies to purchases.
    let t = s.undo.send(&s.alice, &s.bob, &s.token.address, &1, &60, &m);
    assert_eq!(s.undo.try_confirm(&t), Err(Ok(Error::NotProtected)));
}

// -------------------------------------------------------------- schedules

#[test]
fn schedule_makes_held_instalments_until_done() {
    let s = setup();
    let m = memo(&s.env, "Rent");
    let sid = s.undo.schedule(
        &s.alice,
        &s.bob,
        &s.token.address,
        &100,
        &3_600,
        &3,
        &600,
        &m,
    );
    assert_eq!(s.token.allowance(&s.alice, &s.undo.address), 300);
    // No money moves when it's created.
    assert_eq!(s.token.balance(&s.alice), 10_000);

    let first = s.undo.run_schedule(&sid);
    assert_eq!(s.undo.payment(&first).status, Status::Held);
    assert_eq!(s.token.balance(&s.alice), 9_900);
    // Not due again yet.
    assert_eq!(s.undo.try_run_schedule(&sid), Err(Ok(Error::NotDue)));

    // The payer can undo one instalment.
    s.undo.undo(&first);
    assert_eq!(s.token.balance(&s.alice), 10_000);

    advance(&s.env, 3_600);
    s.undo.run_schedule(&sid);
    advance(&s.env, 3_600);
    s.undo.run_schedule(&sid);
    let info = s.undo.schedule_info(&sid);
    assert_eq!(info.left, 0);
    assert!(!info.active);
    assert_eq!(info.payments.len(), 3);
    advance(&s.env, 3_600);
    assert_eq!(s.undo.try_run_schedule(&sid), Err(Ok(Error::ScheduleEnded)));
    assert_eq!(s.undo.schedules_by(&s.alice).len(), 1);
}

#[test]
fn stopped_schedule_withdraws_its_allowance() {
    let s = setup();
    let m = memo(&s.env, "");
    let sid = s
        .undo
        .schedule(&s.alice, &s.bob, &s.token.address, &10, &120, &5, &60, &m);
    s.undo.stop_schedule(&sid);
    assert_eq!(s.token.allowance(&s.alice, &s.undo.address), 0);
    assert_eq!(s.undo.try_run_schedule(&sid), Err(Ok(Error::ScheduleEnded)));
    // Hold must be shorter than the gap between instalments.
    assert_eq!(
        s.undo
            .try_schedule(&s.alice, &s.bob, &s.token.address, &10, &120, &5, &120, &m),
        Err(Ok(Error::HoldTooLong))
    );
    assert_eq!(
        s.undo
            .try_schedule(&s.alice, &s.bob, &s.token.address, &10, &30, &5, &60, &m),
        Err(Ok(Error::BadSchedule))
    );
}

#[test]
fn allowance_expiry_is_stable_across_nearby_ledgers() {
    let t = setup();
    // Two ledgers apart, inside the same step: the same expiry, so a signed
    // approve still matches when the transaction lands.
    t.env.ledger().with_mut(|l| l.sequence_number = 100_000);
    let a = t.env.as_contract(&t.undo.address, || {
        crate::schedules::allowance_expiry(&t.env, 60, 3)
    });
    t.env.ledger().with_mut(|l| l.sequence_number = 100_002);
    let b = t.env.as_contract(&t.undo.address, || {
        crate::schedules::allowance_expiry(&t.env, 60, 3)
    });
    assert_eq!(a, b);
    assert!(a > 100_002 + 17_280 - 4096);
}

#[test]
fn both_sides_of_a_dispute_are_kept_for_the_referee() {
    let s = setup();
    let m = memo(&s.env, "");
    let id = s
        .undo
        .send_protected(&s.alice, &s.bob, &s.token.address, &300, &600, &s.carol, &m);
    assert_eq!(s.undo.dispute_notes(&id), None);
    // The seller can't answer before there's a dispute, and notes can't be empty.
    assert_eq!(
        s.undo.try_respond(&id, &memo(&s.env, "Sent it")),
        Err(Ok(Error::NotDisputed))
    );
    assert_eq!(s.undo.try_dispute(&id, &m), Err(Ok(Error::BadNote)));

    s.undo.dispute(&id, &memo(&s.env, "No shoes after a week"));
    assert_eq!(s.env.auths()[0].0, s.alice);
    let notes = s.undo.dispute_notes(&id).unwrap();
    assert_eq!(notes.reason, memo(&s.env, "No shoes after a week"));
    assert_eq!(notes.reply, m);

    advance(&s.env, 30);
    s.undo
        .respond(&id, &memo(&s.env, "Sent with GIG, tracking 12345"));
    assert_eq!(s.env.auths()[0].0, s.bob);
    let notes = s.undo.dispute_notes(&id).unwrap();
    assert_eq!(notes.reply, memo(&s.env, "Sent with GIG, tracking 12345"));
    assert!(notes.replied_at > notes.opened_at);

    s.undo.settle(&id, &true);
    assert_eq!(
        s.undo.try_respond(&id, &memo(&s.env, "Too late")),
        Err(Ok(Error::NotDisputed))
    );
    // The notes stay as a record of how it was decided.
    assert!(s.undo.dispute_notes(&id).is_some());
}
