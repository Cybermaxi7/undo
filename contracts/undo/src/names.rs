//! Usernames: pay `ada` instead of a 56-character address.
//!
//! One name per account and one account per name, recorded in the contract
//! so every wallet sees the same mapping. Names are 3 to 20 characters of
//! a to z, 0 to 9 and underscore.

use soroban_sdk::{contractevent, contractimpl, Address, Env, String};

use crate::{bump, Error, Key, Undo, UndoArgs, UndoClient};

pub const MIN_NAME: u32 = 3;
pub const MAX_NAME: u32 = 20;

#[contractevent(topics = ["undo", "name"])]
pub struct NameSet {
    #[topic]
    pub owner: Address,
    pub name: String,
}

fn valid(name: &String) -> bool {
    let len = name.len();
    if !(MIN_NAME..=MAX_NAME).contains(&len) {
        return false;
    }
    let mut buf = [0u8; MAX_NAME as usize];
    let bytes = &mut buf[..len as usize];
    name.copy_into_slice(bytes);
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
}

#[contractimpl]
impl Undo {
    /// Claim `name` for `owner`, replacing any name they had before.
    pub fn set_name(env: Env, owner: Address, name: String) -> Result<(), Error> {
        owner.require_auth();
        if !valid(&name) {
            return Err(Error::BadName);
        }
        let store = env.storage().persistent();
        let key = Key::Name(name.clone());
        if let Some(holder) = store.get::<Key, Address>(&key) {
            if holder != owner {
                return Err(Error::NameTaken);
            }
            return Ok(());
        }
        // Free the owner's previous name.
        if let Some(old) = store.get::<Key, String>(&Key::NameOf(owner.clone())) {
            store.remove(&Key::Name(old));
        }
        store.set(&key, &owner);
        bump(&env, &key);
        let back = Key::NameOf(owner.clone());
        store.set(&back, &name);
        bump(&env, &back);
        NameSet { owner, name }.publish(&env);
        Ok(())
    }

    /// The account that owns `name`, if anyone does.
    pub fn resolve(env: Env, name: String) -> Option<Address> {
        env.storage().persistent().get(&Key::Name(name))
    }

    /// The name `owner` goes by, if they have claimed one.
    pub fn name_of(env: Env, owner: Address) -> Option<String> {
        env.storage().persistent().get(&Key::NameOf(owner))
    }
}
