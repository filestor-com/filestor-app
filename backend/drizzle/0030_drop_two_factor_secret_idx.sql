-- Drop the dead index on two_factor.secret.
--
-- `secret` is stored as AES-256-GCM ciphertext (encryptedText, with a fresh
-- random IV per write — see secret-crypto.ts), so the same plaintext never
-- produces the same bytes and an equality index can never be hit. Better
-- Auth's twoFactor plugin looks up rows by user_id (two_factor_user_id_idx)
-- and compares the decrypted secret in application code; it never issues
-- WHERE secret = ?. The index was pure write/storage overhead on a column of
-- sensitive material.
DROP INDEX IF EXISTS "two_factor_secret_idx";
