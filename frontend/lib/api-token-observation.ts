// Document-local ordering of metadata reads and uncertain mutations. This is
// display/recovery evidence only, never admission or authorization authority.
// A receipt is attached only to a successful owner-qualified page response.
let observation = 0;
export function nextApiTokenMetadataObservation(): number { return ++observation; }
