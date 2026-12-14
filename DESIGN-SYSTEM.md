# Boxy UI system

## Planner shortcuts

- Press **⌘K**, **Ctrl K** or **/** to search the workspace. Arrow keys move the selection. Enter opens it and Escape returns focus.
- Click the four summary cards to open the related work. The material exceptions list switches to virtual scrolling above 100 matches. Sorting, filters and exports use the full matching set. Use the table filter to find an off-screen record.
- In Reports, point to a supplier segment or focus the supplier's button to see its share. Click it to see the corresponding purchases.
- In a part record, use the arrow keys on the tabs to move among specifications, BOM, sourcing and history.
- In BOM explorer, choose **Assembly map**. Click a component count to open its branch. Choose a parent in the path to return. The map shows four direct lines per page to keep labels readable. On narrow screens a stacked view replaces pan and zoom. A part number opens the record. Search opens the parent of the first matching line. Use the indented tree for a full list of matches.
- The engineering map includes purchased kit contents. Use flattened totals for purchasing. Changing the map view does not change components, revisions or quantities.

## Development

Run npm ci, npm test and npm run build with Node 24. Vite produces a standalone dist/index.html. Run kit-check.cjs, stress.cjs, design-check.cjs and pilot-ui.cjs with Playwright and Chrome available for browser checks. These use isolated sample data.

The shadcn/ui components in src/components/kit come from the New York v4 registry at https://ui.shadcn.com/r/styles/new-york-v4/ with local imports. See LICENSE.md in that directory. Use Button for actions, Badge with a text label for status, Card for metric surfaces and Tabs for record panels. Dialog and Command provide workspace search through Radix UI and cmdk. Keep destructive confirmations separate from navigation.

src/kit.css loads Tailwind v4 theme and utilities only. No global preflight reset is applied. Its semantic color variables use the existing light/dark tokens from studio.css. Scope future utilities with an explicit source directory. Use DM Sans for UI and IBM Plex Mono for identifiers. Use color with text, respect reduced motion and retain keyboard alternatives to chart interactions. Motion is limited to subtle summary-card feedback.

TanStack Table holds row and column state. TanStack Virtual controls the rendered window. Supplier charts use Recharts. React Flow and Dagre render the read-only assembly branch. Only pass role-filtered workspace data into views. Existing forms and native dialogs continue using their established styles.
