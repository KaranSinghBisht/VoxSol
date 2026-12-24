//! A stand-in for a swap program in VoxSol's Swig tests. Not Jupiter.
//!
//! The first data byte picks a mode, unless the data is Jupiter's `route_v2`.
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
//!
//! `route_v2`: the instruction the app swaps with on mainnet, read as Jupiter's
//! IDL lays it out, so a test can run the very transaction a person signs. Pulls
//! `in_amount` and pays the quote, less what the market has moved since; when
//! that is more than `slippage_bps`, fails with Jupiter's own error 6001.
//!   Data: the discriminator, in_amount (u64 LE), quoted_out_amount (u64 LE),
//!   slippage_bps (u16 LE), then fees and the route plan, which are ignored.
//!   Accounts: 0 to 9 as in the IDL, then
//!     10 pool authority, the PDA of seed "pool"
//!     11 pool token account for the input mint
//!     12 pool token account for the output mint
//!     13 the market: how far below the quote the pool pays, in bps (u16 LE)
#![no_std]

use pinocchio::{
    account_info::AccountInfo,
    cpi::{invoke_signed, invoke_with_bounds},
    instruction::{AccountMeta, Instruction, Seed, Signer},
    program_error::ProgramError,
    pubkey::{find_program_address, Pubkey},
    ProgramResult,
};

pinocchio::program_entrypoint!(process);
pinocchio::no_allocator!();
pinocchio::nostd_panic_handler!();

const MODE_SWAP: u8 = 0;
const MODE_FORWARD: u8 = 1;
const MAX_FORWARD: usize = 8;
const ROUTE_V2: [u8; 8] = [0xbb, 0x64, 0xfa, 0xcc, 0x31, 0xc4, 0xaf, 0x14];
const SLIPPAGE_TOLERANCE_EXCEEDED: u32 = 6001;
const BPS: u64 = 10_000;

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

fn read_u16(data: &[u8], at: usize) -> Result<u64, ProgramError> {
    let bytes = data.get(at..at + 2).ok_or(ProgramError::InvalidInstructionData)?;
    Ok(u64::from(u16::from_le_bytes([bytes[0], bytes[1]])))
}

/// `amount` less `bps` of it, rounded down.
fn less(amount: u64, bps: u64) -> Result<u64, ProgramError> {
    let kept = BPS.checked_sub(bps).ok_or(ProgramError::InvalidInstructionData)?;
    Ok((u128::from(amount) * u128::from(kept) / u128::from(BPS)) as u64)
}

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    if let Some(args) = data.strip_prefix(&ROUTE_V2) {
        return route(program_id, accounts, args);
    }
    match data.first() {
        Some(&MODE_SWAP) => swap(accounts, &data[1..]),
        Some(&MODE_FORWARD) => forward(accounts, &data[1..]),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

/// Moves `amount` from one token account to another, by the owner's signature.
fn transfer(
    token: &AccountInfo,
    from: &AccountInfo,
    to: &AccountInfo,
    owner: &AccountInfo,
    signers: &[Signer],
    amount: u64,
) -> ProgramResult {
    if amount == 0 {
        return Ok(());
    }
    let data = transfer_data(amount);
    let metas = [
        AccountMeta::writable(from.key()),
        AccountMeta::writable(to.key()),
        AccountMeta::readonly_signer(owner.key()),
    ];
    let ix = Instruction { program_id: token.key(), data: &data, accounts: &metas };
    invoke_signed(&ix, &[from, to, owner], signers)
}

fn swap(accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [token, user, user_src, pool_in, pool_out, out, pool, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if data.len() < 17 {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let bump = [data[16]];
    let seeds = [Seed::from(b"pool".as_ref()), Seed::from(bump.as_ref())];
    transfer(token, user_src, pool_in, user, &[], read_u64(data, 0)?)?;
    transfer(token, pool_out, out, pool, &[Signer::from(&seeds)], read_u64(data, 8)?)
}

fn route(program_id: &Pubkey, accounts: &[AccountInfo], args: &[u8]) -> ProgramResult {
    let [user, from, own, _, _, token, _, other, _, _, pool, pool_in, pool_out, market, ..] = accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let quoted = read_u64(args, 8)?;
    let least = less(quoted, read_u16(args, 16)?)?;
    let pays = less(quoted, read_u16(&market.try_borrow_data()?, 0)?)?;
    if pays < least {
        return Err(ProgramError::Custom(SLIPPAGE_TOLERANCE_EXCEEDED));
    }
    let (_, bump) = find_program_address(&[b"pool"], program_id);
    let bump = [bump];
    let seeds = [Seed::from(b"pool".as_ref()), Seed::from(bump.as_ref())];
    // The program's own address in the optional destination's place means none.
    let to = if other.key() == program_id { own } else { other };
    transfer(token, from, pool_in, user, &[], read_u64(args, 0)?)?;
    transfer(token, pool_out, to, pool, &[Signer::from(&seeds)], pays)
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
