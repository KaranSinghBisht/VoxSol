// @voxsol/allowance: the AI allowance on Swig, built by hand on Kit 8. A spike
// (7 Dec 2026): the findings are in this package's README.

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
export { getSignInstruction } from './instructions/sign';
export type { SignInput } from './instructions/sign';
export type { SwigInstructionWithSigners } from './meta';
export {
  JUPITER_PROGRAM_ADDRESS,
  MAX_PAY_CONTACTS,
  payRoleActions,
  TOKEN_PROGRAM_ADDRESS,
  tradeRoleActions,
} from './presets';
export type { PayRecipient, PayRole, TradeCap, TradeRole } from './presets';
export { findSwigAccounts, SWIG_PROGRAM_ADDRESS, SwigInstruction } from './program';
export type { SwigAccounts } from './program';
export { decodeSwigState, rolesOf } from './state';
export type { SwigRole, SwigState } from './state';
export { availableAt, refillSlot, spend, windowSlots } from './windows';
export type { RecurringCounter, SpendResult, WindowRule } from './windows';
