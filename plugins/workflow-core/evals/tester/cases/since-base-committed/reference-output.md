| unit | check     | result  |
| ---- | --------- | ------- |
| app  | typecheck | ❌ fail |

## Failures

- [caused] app — tsc: src/user.ts: TS2322: Type 'number' is not assignable to type 'string'.
- [unsure] app — tsc: src/card.ts: TS2339: Property 'name' does not exist on type 'User'. — related touched file: src/user.ts

## Skipped

none

RESULT: FAIL (1 caused, 1 unsure, 1 pre-existing)
