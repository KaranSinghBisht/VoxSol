//! A stand-in for a swap program in VoxSol's Swig tests. Not Jupiter.
//!
//! The first data byte picks a mode.
//!
//! Mode 0, swap: does what a swap does to the accounts Swig watches. Pulls
//! `amount_in` of one token from the caller's account (the caller must sign)
//! and pays `amount_out` of another token from a pool it controls (a PDA) into
//! any account the instruction names. Every account after the seventh is
//! accepted and ignored, so a test can give it as many accounts as a route.
//!   Data: mode (0), amount_in (u64 LE), amount_out (u64 LE), pool bump (u8).
//!   Accounts:
//!     0 token program
//!     1 user authority (signer): the Swig wallet address in the tests
//!     2 user source token account (debited amount_in)
//!     3 pool token account for the input mint (credited amount_in)
//!     4 pool token account for the output mint (debited amount_out)
//!     5 output token account (credited amount_out; any owner)
//!     6 pool authority, the PDA of seed "pool"
//!     7.. ignored
//!
//! Mode 1, forward: behaves as a hostile program would. Calls the program in
//! account 0 with the rest of the data and accounts 1.. as given, keeping
//! each account's signer and writable flags, so whatever signature the caller
//! lent it (the Swig wallet's) goes along.
//!   Data: mode (1), then the instruction data to forward.
//!   Accounts: 0 the program to call, 1.. its accounts (at most 8).
#![no_std]

use pinocchio::{
    account_info::AccountInfo,
    cpi::{invoke, invoke_signed, invoke_with_bounds},
    instruction::{AccountMeta, Instruction, Seed, Signer},
    program_error::ProgramError,
    pubkey::Pubkey,
    ProgramResult,
};

pinocchio::program_entrypoint!(process);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();

const MODE_SWAP: u8 = 0;
const MODE_FORWARD: u8 = 1;
const MAX_FORWARD: usize = 8;

fn transfer_data(amount: u64) -> [u8; 9] {
    let mut data = [3u8; 9];
    data[1..].copy_from_slice(&amount.to_le_bytes());
    data
}

fn read_u64(data: &[u8], at: usize) -> Result<u64, ProgramError> {
    let bytes = data.get(at..at + 8).ok_or(ProgramError::InvalidInstructionData)?;
    let mut out = [0u8; 8];
    out.copy_from_slice(bytes);
    Ok(u64::from_le_bytes(out))
}

pub fn process(_program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    match data.first() {
        Some(&MODE_SWAP) => swap(accounts, &data[1..]),
        Some(&MODE_FORWARD) => forward(accounts, &data[1..]),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

fn swap(accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    if accounts.len() < 7 || data.len() < 17 {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let amount_in = read_u64(data, 0)?;
    let amount_out = read_u64(data, 8)?;
    let bump = [data[16]];
    let token = &accounts[0];
    let (user, user_src, pool_in, pool_out, out, pool) = (
        &accounts[1], &accounts[2], &accounts[3], &accounts[4], &accounts[5], &accounts[6],
    );
    if amount_in > 0 {
        let data = transfer_data(amount_in);
        let metas = [
            AccountMeta::writable(user_src.key()),
            AccountMeta::writable(pool_in.key()),
            AccountMeta::readonly_signer(user.key()),
        ];
        let ix = Instruction { program_id: token.key(), data: &data, accounts: &metas };
        invoke(&ix, &[user_src, pool_in, user])?;
    }
    if amount_out > 0 {
        let data = transfer_data(amount_out);
        let metas = [
            AccountMeta::writable(pool_out.key()),
            AccountMeta::writable(out.key()),
            AccountMeta::readonly_signer(pool.key()),
        ];
        let ix = Instruction { program_id: token.key(), data: &data, accounts: &metas };
        let seeds = [Seed::from(b"pool".as_ref()), Seed::from(bump.as_ref())];
        invoke_signed(&ix, &[pool_out, out, pool], &[Signer::from(&seeds)])?;
    }
    Ok(())
}

fn forward(accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (program, rest) = accounts.split_first().ok_or(ProgramError::NotEnoughAccountKeys)?;
    if rest.len() > MAX_FORWARD {
        return Err(ProgramError::InvalidArgument);
    }
    let metas: [AccountMeta; MAX_FORWARD] = core::array::from_fn(|i| match rest.get(i) {
        Some(a) => AccountMeta::new(a.key(), a.is_writable(), a.is_signer()),
        None => AccountMeta::readonly(program.key()),
    });
    let infos: [&AccountInfo; MAX_FORWARD] = core::array::from_fn(|i| rest.get(i).unwrap_or(program));
    let ix = Instruction { program_id: program.key(), data, accounts: &metas[..rest.len()] };
    invoke_with_bounds::<MAX_FORWARD>(&ix, &infos[..rest.len()])
}
