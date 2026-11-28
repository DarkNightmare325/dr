# 10 — Inventory and Stock Movement Source Analysis

## Scope and source

Source audited: \`feature/treatment-picker-per-user-permissions-currentbase-20261125\`, commit \`6b0d00ab303bf1d6dd79fdd41510ea0b91cb7b50\`.

This is an analysis-only report. It does not change application code, permissions, or clinic data.

## 1. Current inventory operations and permission rules

The user-facing Inventory page currently exposes these operations:
- View the inventory catalogue.
- Create a catalogue item with initial quantity and alert threshold.
- Edit an item's name, category, unit, and alert threshold.
- Deactivate an item (soft deactivation; history is preserved).
- Record an inbound or outbound stock movement.
- View/search/filter/paginate the movement history.
- Export catalogue rows or transaction history to CSV.

The current Context command gates are:
- Create item: \`create_inventory_items\` or \`manage_inventory\`.
- Edit item metadata: \`edit_inventory_items\` or \`manage_inventory\`.
- Deactivate item: \`delete_inventory_items\` or \`manage_inventory\`.
- Record stock movement: \`adjust_inventory\` or \`manage_inventory\`.

The page's visibility logic is broader than the command gates:
- Catalogue data becomes visible to users with \`view_inventory\`, \`manage_inventory\`, \`export_inventory\`, create/edit/deactivate/adjust grants, or \`view_accounting\`.
- Movement history becomes visible in the UI to \`manage_inventory\`, \`view_inventory_transactions\`, \`adjust_inventory\`, or \`view_accounting\`.
- CSV export is gated by \`export_inventory\`.

This creates implicit privilege expansion: a user who can create or edit one item can receive the whole inventory catalogue; a user who can adjust stock also gets the history view; and accounting access is treated as inventory/history access in the page.

## 2. Verified UI ↔ Host read-permission mismatch

The main-process query handler calculates inventory-history access using \`view_accounting\` as one candidate, but it then independently calls \`hasKeyPermission(session, 'inventory_tx', 'read')\`.

The canonical key policy for \`inventory_tx\` allows read through \`view_inventory_transactions\`, \`manage_inventory\`, or \`adjust_inventory\`; it does not include \`view_accounting\`.

Therefore, a user holding only \`view_accounting\` passes the page's UI visibility condition and the first Main-process predicate, but fails the second Main-process predicate and receives an empty history page. The tab can appear available while the trusted query silently returns no rows.

The redesign must avoid layered predicates with slightly different permission lists. Each read command should have one canonical authorization definition and return a typed permission-denied result rather than a misleading empty successful page.

## 3. Current stock movement write path

The Context's \`recordStockMovement\` command:
1. Requires \`adjust_inventory\` (or \`manage_inventory\`).
2. Rejects a closed workday.
3. Requires an active inventory item.
4. Validates movement type and positive safe-integer quantity.
5. Checks available quantity for outbound movement and numeric overflow.
6. Applies a short-window duplicate-submission guard in the renderer.
7. Updates the item's quantity and appends an immutable \`inventory_tx\` record.
8. Records an audit event.

The trusted Main-process inventory merger also checks:
- A new movement requires \`adjust_inventory\` (or \`manage_inventory\`).
- Movement IDs are new; persisted movement rows cannot be edited or deleted.
- Movement type, item identity, quantity, date, description, and creator shape.
- Item metadata changes require \`edit_inventory_items\`.
- Item creation requires \`create_inventory_items\`.
- Deactivation requires \`delete_inventory_items\`.
- Quantity cannot be changed except by a corresponding movement, and the resulting quantity must match the recorded movement delta without becoming negative.

This is stronger than the current shift/payroll Host path, but the workday check is present in the renderer command; the Main inventory merger invoked by the batch writer is not supplied the authoritative workday state and does not independently enforce the workday rule. A future Host command must enforce workday status itself.

The renderer's duplicate-submission guard is not a server idempotency key: a retry or alternate client can generate a new movement ID. The future Host API should accept an idempotency key and return the prior committed result for a genuine retry.

## 4. Atomicity of item balance and movement record

The current persistence effect groups \`inventory\` and \`inventory_tx_changes\` into one \`setMany\` request. The Electron SQLite store wraps all values in that request in one SQLite transaction, so the quantity projection and matching movement record are committed together or rolled back together, along with any audit changes included in the batch.

This is an important property to preserve. In PostgreSQL, stock quantity and immutable stock-ledger insertion must be in one transaction, with concurrency-safe locking/conditional update so two simultaneous outbound movements cannot both spend the same units.

The current Context command returns a boolean immediately after updating React state; the actual \`setMany\` write is asynchronous. The UI can therefore report a local success before the Main process confirms commit. A later failed batch is reported through a global storage-write error event. The new Host command must return success only after commit and only then allow the UI to show success or a final inventory quantity.

## 5. Initial stock and movement corrections

Creating an item stores its initial quantity directly in the inventory catalogue and sets \`lastRestockedJalali\`; it does not create an opening-balance movement in \`inventory_tx\`. Therefore, the transaction history is not a complete stock ledger from the moment the item is created.

Movement rows are append-only and there is no current Context command for editing/deleting a movement or recording a formal reversal/correction. Preserve immutability, but design a separate correction/reversal operation that creates a linked compensating entry rather than mutating history. Decide whether new item creation with opening stock should create an explicit opening-balance entry in the ledger.

## 6. Host validation and concurrency requirements for the rewrite

The PostgreSQL Host command for stock movement should atomically:
- Authorize the exact stock movement command before writes.
- Lock or conditionally update the specific inventory item.
- Validate that the item is active and the requested quantity is valid.
- Ensure outbound quantity does not exceed authoritative stock after considering concurrent movements.
- Insert one immutable movement row with a stable idempotency key.
- Update the quantity projection or derive it from the ledger under a documented strategy.
- Append the audit event in the same transaction.
- Commit all effects or none.

Catalogue CRUD, movement history reads, exports, and adjustments should be distinct commands with distinct policy entries. A grant to create a catalogue item should not automatically reveal the full catalogue or historical transactions unless that visibility is explicitly included in the approved role matrix.

## 7. Permission-redesign inventory suggested by this source trace

These are operation families to model in the final catalogue, not proposed final permission IDs:
- View inventory catalogue/list and item details.
- Create catalogue item (including an explicit opening-balance choice).
- Edit catalogue metadata.
- Deactivate catalogue item.
- View stock movement history.
- Record inbound movement.
- Record outbound movement.
- Export catalogue.
- Export stock movement history.
- Record a stock correction/reversal, if approved.

Do not retain a generic \`manage_inventory\` grant that silently expands into all the above unless the owner explicitly wants a deliberately broad role preset.

## Open design items and current decisions

- **Opening stock:** Resolved for the Host design. A nonzero initial quantity is represented by an immutable `opening` movement in the same transaction as item creation.
- **Correction/reversal:** Still open. The current Host exposes inbound/outbound only; a correction must be a separately approved compensating movement, never an edit/delete.
- **Separate history/export grants:** Resolved. Catalogue view, movement view, catalogue export and movement export have separate canonical permissions.
- **Workday-close behavior:** Still open for owner review. The legacy renderer blocked movements on a closed day, but the Host POC has no authoritative workday policy table on this path. Do not infer a restriction until the policy is approved and wired server-side.
- **Current quantity:** Resolved as an immutable movement ledger plus rebuildable `inventory_balance_projections`; reconciliation/rebuild tooling is still open.

These remaining decisions do not block implementing the approved catalogue and inbound/outbound movement slice.

## Explicit non-scope

The original source-analysis pass did not change application code, permissions or clinic data. The separate Host implementation status is recorded above.


## 2026-11-28 — PostgreSQL Host inventory implementation status

The original source analysis above was read-only when authored. The current Host branch now includes migration `0063_inventory_ledger_and_balance_projection.sql` and these distinct operations:

- `inventory.catalog.view`: bounded catalogue projection, active/inactive filter, category/search and low-stock filter.
- `inventory.item.create`: creates metadata, zero-balance projection and (when opening quantity is nonzero) a formal append-only `opening` movement in the same command transaction.
- `inventory.item.edit`: metadata-only updates. Quantity cannot be edited through this command.
- `inventory.item.deactivate`: soft deactivation only when the projected balance is zero; movement history is retained.
- `inventory.movement.view`: bounded Jalali-date/item/kind movement history projection.
- `inventory.stock.movement.record`: inbound/outbound only. It locks the item and balance projection, rejects inactive items, checks exact thousandth quantities, rejects outbound quantities greater than current stock, appends an immutable movement and changes the balance projection in the same transaction.
- `inventory.catalog.export` and `inventory.movement.export`: separate permissioned export payload commands, each bounded to 5,000 rows and explicit field allowlists.

Current quantity is not stored on the item row. `inventory_balance_projections` is a rebuildable projection with `source_movement_version`; `inventory_movements` is the append-only operational ledger. The command returns structured CSV export payloads; final downloadable file generation and UI wiring remain separate work.

The Host uses PostgreSQL row locks for item/projection writes and performs arithmetic using integer thousandths in JavaScript validation plus exact NUMERIC SQL operations. Outbound updates also have a database-side `current_quantity >= requested quantity` predicate.

### Inventory decisions still open

- No correction/reversal command is exposed yet. It requires a separately approved permission/workflow and must use a compensating movement.
- The Host now enforces the authoritative current-day state inside the command transaction for inbound/outbound movements and for item creation when a positive opening balance creates a ledger movement. A closed day blocks these writes before any catalogue/ledger/projection mutation. Zero-opening metadata-only item creation is not blocked.
- Projection rebuild/reconciliation and PostgreSQL concurrency tests remain open.
- UI wiring, export-file serialization, and manual-owner acceptance remain open.

No tests, source checks, migrations or PostgreSQL integration tests were executed for this increment.


## 2026-11-28 — Workday guard added to the Host stock-movement command

The Host now checks the authoritative clinic-local workday inside the stock-movement command transaction. Inbound/outbound movement holds a shared lock on the current day's row; if it is closed, no ledger or quantity-projection write occurs. The Manager close command takes the conflicting exclusive lock. This closes the former renderer-only restriction gap for Host stock movements. Initial catalogue creation/opening balance remains an explicitly separate setup operation. Correction/reversal policy, projection rebuild tooling, PostgreSQL concurrency validation and UI remain open.
