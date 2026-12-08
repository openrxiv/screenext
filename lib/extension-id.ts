// The manifest `key` pins the extension ID, so it is the same on every
// machine and every unpacked install. This is the PUBLIC key: safe to commit.
// The private key (keys/screenext.pem, gitignored) is only needed to sign a
// .crx; loading unpacked or zipping for upload doesn't use it.
export const EXTENSION_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA4QbFmx5tnMGTzxESH4eT7hCVVbcu2CbpmZiP6Hx65SNvFoz666CgTcdB2IXdDjixTEN9s76kqit4nQalI2yFS1x24IyDy9PNscmFaSO6Vz5tXmie9LZsjRZydjwRKyEga9viBef6Z+pJpU7hiiXHEcGNI6PwlWLFYUO2r0LbcphdMwK1vJRchxhbzn/N0Iak7D6rNfGSCjqBh5ER9UWtPTZm3UIVJVJJFeDWyOwa3JXpylh3tNvAa5auvsOeQgslsTmcfSxAYIX5VFgV+yT3d9zEGuGY/Y5naruAejC5OgUIYIGvVli0S+pG3mbfj/gYtbGhMKf52E72UkGHC9lcvQIDAQAB';

/** The ID Chrome derives from EXTENSION_PUBLIC_KEY (checked in tests/extension-id.test.ts). */
export const EXTENSION_ID = 'fhcdhfcefdhfehmfgechbbnbhiechnio';
