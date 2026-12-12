// @voxsol/allowance: the AI allowance on Swig, built by hand on Kit 8. The
// plans build every allowance transaction from public keys; the reader turns
// the Swig account into limits and what is left; the check is what the
// browser runs before the device key signs. Findings are in the README.

export { decodeActions, encodeActions, Permission } from './actions';
export { sizeTotals } from './budget';
export type { BudgetInput, BudgetToken, TokenTotal } from './budget';
export type { DecodedAction, SwigAction } from './actions';
export { SwigErrorCode } from './errors';
export type { SwigErrorName } from './errors';
export { getCreateSwigInstruction } from './instructions/create';
export type { CreatedSwig, CreateSwigInput } from './instructions/create';
export {
  getAddRoleInstruction,
  getRemoveRoleInstruction,
  getReplaceRoleKeyInstruction,
  getUpdateRoleInstruction,
} from './instructions/roles';
export type {
  ActingRole,
  AddRoleInput,
  RemoveRoleInput,
  ReplaceKeyInput,
  UpdateRoleInput,
} from './instructions/roles';
export { getSetRentClaimerInstruction } from './instructions/rent-claimer';
export type { SetRentClaimerInput } from './instructions/rent-claimer';
export { getRoleKeyCheckInstruction, getSignInstruction } from './instructions/sign';
export type { RoleKeyCheckInput, SignInput } from './instructions/sign';
export type { SignerInput, SwigInstructionWithSigners } from './meta';
export {
  JUPITER_PROGRAM_ADDRESS,
  MAX_PAY_CONTACTS,
  payRoleActions,
  TOKEN_PROGRAM_ADDRESS,
  tradeRoleActions,
  WRAPPED_SOL_MINT,
} from './presets';
export type {
  AllowancePreset,
  PayRecipient,
  PayRole,
  PayTotal,
  TradeCap,
  TradeRole,
} from './presets';
export {
  findAllowanceTokenAccount,
  findAssociatedTokenAccount,
  findSwigAccounts,
  findSwigWalletAddress,
  SWIG_PROGRAM_ADDRESS,
  SwigInstruction,
} from './program';
export type { SwigAccounts } from './program';
export { ID_DOMAIN, allowanceId, discoverAllowances } from './discover';
export type { ClassifiedAccount, Discovery, DiscoveryRead } from './discover';
export { decodeSwigState, readSwigLayout, rolesOf, TailKind } from './state';
export type { RoleSpan, SwigHeader, SwigLayout, SwigRole, SwigState } from './state';
export { estimateSlotTime, REACHED_MARGIN_SLOTS, SLOT_TIME_UNKNOWN } from './clock';
export type { SlotClockInput, SlotSample, SlotTime, SlotTimeUnknown } from './clock';
export { availableAt, refillSlot, spend, windowSlots } from './windows';
export type { RecurringCounter, SpendResult, WindowRule } from './windows';

export * from './plan/index';
export * from './check/index';

export { readAllowance } from './read/allowance';
export type { AllowanceView, ContactView, RoleView, TokenView, WindowView } from './read/allowance';
export { checkStoredCaps } from './read/stored';
export type { StoredCapCheck } from './read/stored';
export { matchesPreset, matchesSetupStep, PRESET_DIFFERENCES } from './read/preset';
export type {
  PresetDifference,
  PresetDifferenceCode,
  PresetMatch,
  SetupStepMatch,
  SetupStepRoles,
} from './read/preset';
