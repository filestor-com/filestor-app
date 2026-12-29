import { getClientAddress } from "../security";

export function auditRequestContext(request: Request) {
  return {
    ipAddress: getClientAddress(request),
    userAgent: request.headers.get("user-agent"),
  };
}
