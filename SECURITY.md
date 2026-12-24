# Security policy

## Report a vulnerability

Write to hello@infrar.io with "Security" in the subject. Please do not open a public issue.
Include the version or commit, the steps to reproduce and the impact you see.

We aim to answer within three working days. We will keep you informed, agree on a disclosure
date and credit you if you wish.

Test only on an installation you control. Do not test on Marscal Cloud in a way that could
reach other people's data or disturb the service.

## Supported versions

Fixes are released for the latest version. Before 1.0 there are no older maintained versions.

## For operators

- Keep `MARSCAL_ENCRYPTION_KEY` out of the database backups. It protects calendar
  credentials and derives the private links of guests.
- Put the service behind HTTPS and one trusted proxy.
- Restrict who can register, as [self-hosting](docs/self-hosting.md) describes.

[Architecture](docs/ARCHITECTURE.md#security-notes) lists the protections in the code.
