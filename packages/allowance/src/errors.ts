// Swig's custom error codes that the allowance tests observe, from
// program/src/error.rs (SwigError, from 0) and state/src/lib.rs
// (SwigStateError from 1000, SwigAuthenticateError from 3000) in the build
// swig-live.json pins. A refusal the app shows the user should map one of
// these to its own words, never show a log line.
//
// Not every refusal is a Swig code: a recurring limit that runs out fails with
// Solana's built-in InsufficientFunds, and the token program's own checks
// surface as the token program's codes.

export const SwigErrorCode = {
  /** The role id does not exist (any more): after Stop AI or a device swap. */
  InvalidAuthorityNotFoundByRoleId: 12,
  /** A protected account changed beyond its balance: an authority or delegate was set. */
  AccountDataModifiedUnexpectedly: 43,
  /** SetRentClaimerV1 on a Swig that already has one: it is set once. */
  RentClaimerAlreadySet: 59,
  /** Freed rent would not reach the rent claimer: it was not passed, or not paid. */
  InvalidRentClaimerDestination: 61,
  /** The wallet address's owner or size changed during the call. */
  WalletAddressInvariantViolation: 71,
  /** A role was given two limits of one kind for one mint. */
  DuplicateTokenLimit: 1016,
  /** An Ed25519 role's key did not sign, or a different key did. */
  PermissionDenied: 3005,
  /** No action covers this: a program, a token, or a destination not allowed. */
  PermissionDeniedMissingPermission: 3006,
  /** Adding, changing or removing another role needs All or ManageAuthority. */
  PermissionDeniedToManageAuthority: 3010,
  /** A one-off total (TokenLimit) is spent. */
  PermissionDeniedInsufficientBalance: 3011,
  PermissionDeniedCannotRemoveRootAuthority: 3012,
  /** A contact's per-window cap is spent. */
  PermissionDeniedRecurringTokenDestinationLimitExceeded: 3032,
} as const;

export type SwigErrorName = keyof typeof SwigErrorCode;
