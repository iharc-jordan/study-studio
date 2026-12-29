# Packaging for TestFlight

[Package for TestFlight](../.github/workflows/testflight.yml) builds an encrypted App Store package. A maintainer reviews and uploads the signed IPA from a trusted machine. Signing for a device, TestFlight distribution and App Store publication are separate steps.

The workflow checks for the iOS 27 SDK or newer before signing, in preparation for [Apple’s April 2027 upload requirements](https://developer.apple.com/support/upcoming-requirements/). The app still runs on iOS and iPadOS 17 or newer. Use the default iOS workflow to check the simulator and unsigned device builds first.

## Set up the release environment

1. Create a [GitHub environment](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) named `testflight`. Select deployment branches and tags, then allow exactly the branch `main`. Leave the tag list empty. Restrict changes to `main` and review workflow, project and build script changes before signing.
2. Obtain an [Apple Distribution certificate and App Store Connect provisioning profile](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile/) for the app's registered bundle identifier. Use a unique password for the PKCS#12 archive.
3. Generate a 3072-bit RSA recipient key pair on the trusted machine. Keep the private key protected there. The workflow needs the public key in DER SubjectPublicKeyInfo format.
4. Set the following **environment secrets** using the [GitHub CLI](https://cli.github.com/manual/gh_secret_set) or the environment settings. Use standard input when using the CLI. Keep signing files, private keys, decrypted packages and account details outside the repository.

| Secret | Value |
| --- | --- |
| `IOS_DISTRIBUTION_P12_BASE64` | Base64 of the password-protected PKCS#12 archive containing the certificate and matching private key |
| `IOS_DISTRIBUTION_P12_PASSWORD` | Archive password |
| `IOS_PROFILE_BASE64` | Base64 of the signed App Store Connect provisioning profile |
| `IOS_TEAM_ID` | Apple developer team identifier |
| `IPA_RECIPIENT_SPKI_BASE64` | Base64 of the package recipient's DER public key |

Keep the App Store Connect upload credential on the trusted machine. The build job has read-only repository access and needs no App Store Connect API credential. The simulator workflow has no signing environment.

## Build and upload

1. Check the commit on `main` and inspect its iPhone and iPad test results. Set the release version in `ios/project.yml` when changing versions. Use a new positive integer for each uploaded build.
2. Under **Actions → Package for TestFlight → Run workflow**, select `main`, enter the build number and start the run. Approve any configured environment review after checking the commit.
3. On the hosted Mac, the script imports the distribution identity into a temporary keychain and checks that the team, app, certificate and profile agree. Xcode archives for iOS and exports with manual signing. The script verifies the signature, profile, build number and shared assets before encrypting the IPA. Only fixed stage messages are logged during signing. The job removes the temporary keychain, profile and plaintext copies.
4. Download the artifact from the exact run within **one day**. Record its full commit SHA and build number. Confirm its source and GitHub artifact digest before opening it. Extract `StudyStudio.ipa.sealed` and open it on the machine holding the paired private key. Reject any unexpected build, commit or profile.
5. [Upload the IPA to App Store Connect](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/). Check processing status, any compliance questions and the selected TestFlight group. Install and test the processed build on a real device. Never attach the decrypted IPA or provisioning profile to a public issue.

A failed signing step reports its stage without logging names or identifiers. For identity failures, check the certificate dates, private key and password. For profile failures, check the team, app ID and distribution certificate. For build errors, reproduce the archive on a trusted Mac and keep the diagnostic files private.

## Encrypted artifact format

The [Node packaging script](release/seal-ipa.mjs) uses [Node's crypto library](https://nodejs.org/api/crypto.html) to generate a fresh 32-byte key and 12-byte nonce per package. It wraps the key with RSA-OAEP using SHA-256 and encrypts the signed IPA with AES-256-GCM. The first 453 bytes are authenticated as associated data.

| Offset | Bytes | Contents |
| --- | ---: | --- |
| 0 | 8 | ASCII `STUDIO01` |
| 8 | 9 | ASCII decimal build number padded on the left with zeros |
| 17 | 40 | Lowercase ASCII commit SHA |
| 57 | 384 | Wrapped key |
| 441 | 12 | Nonce |
| 453 | 16 | Authentication tag |
| 469 | Remaining | Encrypted IPA |

Verify the build, commit and authentication tag before writing the plaintext. Encryption protects the contents of the artifact. Its provenance depends on the trusted workflow run and the Apple signature.
