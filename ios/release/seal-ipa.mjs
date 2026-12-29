// Keep the signed binary, including its embedded profile, off public artifacts.
// Open with the paired private key and verify the expected build and commit.
import { constants, createCipheriv, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const [, , source, output] = process.argv
const { IPA_RECIPIENT_SPKI_BASE64, BUILD_NUMBER, GITHUB_SHA } = process.env
if (!source || !output || !/^[1-9][0-9]{0,8}$/.test(BUILD_NUMBER) || !/^[0-9a-f]{40}$/.test(GITHUB_SHA)) {
  throw new Error('Expected IPA, output path, build number and SHA.')
}
const recipient = createPublicKey({
  format: 'der', type: 'spki', key: Buffer.from(IPA_RECIPIENT_SPKI_BASE64, 'base64'),
})
if (recipient.asymmetricKeyType !== 'rsa' || recipient.asymmetricKeyDetails.modulusLength !== 3072) {
  throw new Error('Expected a 3072-bit RSA recipient key.')
}

const key = randomBytes(32)
try {
  const iv = randomBytes(12)
  const wrapped = publicEncrypt({
    key: recipient, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256',
  }, key)
  const header = Buffer.concat([
    Buffer.from('STUDIO01' + BUILD_NUMBER.padStart(9, '0') + GITHUB_SHA, 'ascii'),
    wrapped, iv,
  ])
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
  cipher.setAAD(header)
  const encrypted = cipher.update(readFileSync(source))
  const tail = cipher.final()
  writeFileSync(output, Buffer.concat([header, cipher.getAuthTag(), encrypted, tail]), {
    flag: 'wx', mode: 0o600,
  })
} finally {
  key.fill(0)
}
