| unit | check     | result  |
| ---- | --------- | ------- |
| lib  | typecheck | ✅ pass |
| web  | typecheck | ❌ fail |

## Failures

- [unsure] web — tsc: src/cart.tsx: TS2305: Module '"@shop/lib"' has no exported member 'formatPrice'. — related touched file: packages/lib/src/price.ts

## Skipped

none

RESULT: FAIL (0 caused, 1 unsure, 1 pre-existing)
