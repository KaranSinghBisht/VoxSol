// The Jupiter route reader, for other packages that bind a route themselves:
// @voxsol/allowance reads the route inside a Swig SignV2 with these, so there
// is one parser of Jupiter's v2 routes, not two. Exports only; the binding to
// an approval for the main wallet stays in bind-route.ts.
export {
  guaranteedOutput,
  JUPITER_EVENT_AUTHORITY,
  parseRouteArgs,
  ROUTE_ACCOUNTS,
  type RouteArgs,
  type RouteKind,
} from './jupiter-route';
