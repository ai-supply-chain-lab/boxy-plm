# Contributing to Boxy PLM

Thanks for your interest. Bug reports, questions and ideas are welcome as GitHub issues.

## Before you send a pull request

Boxy is published under the GNU AGPL v3, and AI Supply Chain Lab also offers it under a separate commercial license. To keep that possible, every code contribution needs a contributor agreement before it can be merged.

By opening a pull request you confirm that:

1. The work is your own, and you have the right to contribute it. It contains no code, data or names belonging to your employer or anyone else.
2. You grant Alain Matar (AI Supply Chain Lab) a perpetual, worldwide, non-exclusive, royalty-free, irrevocable license to use, modify, sublicense and distribute your contribution under the AGPL v3 and under any other license, including commercial ones.
3. You keep the copyright in your contribution and can use it however you like.

Pull requests that don't accept these terms can't be merged. Please open an issue first for larger changes, so we can agree on the approach before you write the code.

## Checks

Run these before opening a pull request:

```bash
npm ci
npm test
npm run build
```

## Data

Use only fictional data in examples, tests and screenshots. Never include real customer, supplier, employer or personal data.

## Security problems

Please don't describe a security problem in a public issue. Open an issue titled "Security contact" without details, and we'll arrange a private way to share them.
