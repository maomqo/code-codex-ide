export const style1 = String.raw`  *, *::before, *::after { box-sizing: border-box; }
  button { font: inherit; }

  .frame {
    position: relative;
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr);
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--code-codex-pane-surface, var(--cle-paper));
    border-radius: var(--code-codex-pane-radius, 10px);
  }
  .frame[data-git-history-open="true"] {
    grid-template-rows: auto auto minmax(0, 1fr) var(--cle-git-history-height, 33.333%);
  }
  .frame[data-git-history-resizing="true"] { cursor: ns-resize; user-select: none; }

  .activity-bus {
    position: absolute;
    inset: 0 auto 0 0;
    z-index: 4;
    width: 2px;
    opacity: 0;
  }
  :host([data-state="error"]) .activity-bus,
  :host([data-state="incompatible"]) .activity-bus {
    background: var(--cle-deleted);
    opacity: 1;
  }

  .masthead {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: "project actions";
    align-items: center;
    column-gap: 4px;
    height: var(--code-codex-topbar-height, 44px);
    padding: 4px 6px 4px 10px;
    background: var(--code-codex-pane-surface, var(--cle-paper));
    border-bottom: 0;
  }
  .masthead { grid-row: 1; }
  .disk-address {
    grid-row: 2;
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    min-height: 28px;
    margin: 0 8px 3px;
    padding: 2px 4px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    background: color-mix(in srgb, var(--cle-ink) 4%, transparent);
    border-radius: 7px;
  }
  .disk-address:has(.disk-address-input) {
    overflow: hidden;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--cle-focus) 55%, transparent);
  }
  .disk-address:has(.disk-address-input[aria-invalid="true"]) { box-shadow: inset 0 0 0 1px var(--cle-deleted); }
  .disk-address-input {
    flex: 1 1 auto;
    width: 100%;
    min-width: 0;
    height: 24px;
    padding: 0 4px;
    font: inherit;
    font-size: 12px;
    color: var(--cle-ink);
    background: transparent;
    border: 0;
    outline: 0;
  }
  .disk-address-edit {
    flex: 1 0 18px;
    align-self: stretch;
    padding: 0;
    background: transparent;
    border: 0;
    border-radius: 4px;
    cursor: text;
  }
  .disk-address-edit:focus-visible { outline: 2px solid var(--cle-focus); outline-offset: -2px; }
  .disk-address-crumb {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 4px;
    max-width: 80%;
    height: 24px;
    padding: 0 4px;
    color: var(--cle-muted);
    background: transparent;
    border: 0;
    border-radius: 4px;
    font-size: 12px;
    cursor: pointer;
  }
  .disk-address-crumb[aria-current="location"] { color: var(--cle-ink); }
  .disk-address-crumb:hover { color: var(--cle-ink); background: var(--cle-hover); }
  .disk-address-crumb:focus-visible { outline: 2px solid var(--cle-focus); outline-offset: -2px; }
  .disk-address-separator { display: inline-flex; flex: 0 0 9px; color: var(--cle-muted); pointer-events: none; }
  .disk-address-separator svg { width: 9px; height: 9px; }
  .disk-tree { grid-row: 3; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 4px 7px; }
  .pane-divider.resize-handle { inset-inline-end: calc(-1 * var(--code-codex-pane-gap, 8px)); }
  .disk-tree > details[open] { padding-bottom: 3px; }
  .disk-tree-row { width: 100%; display: flex; align-items: center; min-height: 27px; gap: 6px; padding: 3px 5px; text-align: start; color: var(--cle-ink); background: transparent; border: 0; border-radius: 5px; cursor: pointer; }
  .disk-tree-row:hover { background: var(--cle-hover); }
  .disk-tree-row:focus-visible { outline: 2px solid var(--cle-focus); outline-offset: -2px; }
  .disk-tree summary::-webkit-details-marker { display: none; }
  .disk-tree summary::before { content: ''; width: 5px; height: 5px; flex: 0 0 5px; margin-inline: 1px 3px; border-block-start: 1px solid var(--cle-muted); border-inline-end: 1px solid var(--cle-muted); transform: rotate(45deg); }
  .disk-tree details[open] > summary::before { transform: rotate(135deg); }
  .disk-root-label { font-weight: 600; }
  .disk-file { padding-inline-start: 19px; }
  .disk-entry-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .disk-tree-children { padding-inline-start: 11px; }
  .disk-tree-icon { display: inline-flex; width: 15px; height: 15px; flex: 0 0 15px; color: var(--cle-muted); }
  .disk-tree-icon svg { width: 100%; height: 100%; }
  .disk-folder-icon { color: #c58b0b; }
  .disk-folder-icon svg { fill: #ffd256; }
  .disk-tree-icon[data-file-kind] { color: #8399b8; }
  .disk-tree-icon:is([data-file-category="code"], [data-file-category="document"]) { color: #2888ef; }
  .disk-tree-icon:is([data-file-category="web"], [data-file-category="archive"], [data-file-category="version-control"]) { color: #ed7438; }
  .disk-tree-icon:is([data-file-category="data"], [data-file-category="config"], [data-file-kind="javascript"]) { color: #c89008; }
  .disk-tree-icon:is([data-file-category="media"], [data-file-kind="csharp"]) { color: #9663ed; }
  .disk-tree-icon:is([data-file-category="database"], [data-file-kind="markdown"]) { color: #0899af; }
  .disk-tree-icon:is([data-file-category="terminal"], [data-file-kind="spreadsheet"], [data-file-kind="csv"], [data-file-kind="tsv"]) { color: #19a35b; }
  .disk-tree-icon[data-file-kind="pdf"] { color: #ee535f; }
  .disk-tree-message { padding: 4px 8px 4px 18px; color: var(--cle-muted); }
  .masthead[data-drop-target="true"] {
    box-shadow: inset 0 0 0 2px var(--cle-focus);
  }

  .project-name {
    grid-area: project;
    min-width: 0;
    overflow: hidden;
    margin: 0;
    color: var(--cle-ink);
    font-size: 13px;
    font-weight: 600;
    line-height: 20px;
    letter-spacing: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .masthead-actions {
    grid-area: actions;
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }
  .icon-button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 26px;
    padding: 0;
    color: var(--cle-muted);
    background: transparent;
    border: 0;
    border-radius: 6px;
    cursor: pointer;
  }
  .icon-button:hover { color: var(--cle-ink); background: var(--cle-hover); }
  .icon-button:focus-visible { outline: 2px solid var(--cle-focus); outline-offset: -2px; }
  .masthead .icon-button svg { stroke-width: 1.2; }
  .icon-button svg,
  .file-search-icon svg,
  .node-icon svg,
  .twisty svg,
  .context-menu-icon svg,
  .state-mark svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .file-search-toolbar {
    grid-row: 3;
    padding: 8px 10px 4px;
    background: var(--cle-paper);
  }
  .file-search-toolbar[hidden] { display: none; }
  .file-search {
    position: relative;
    display: block;
    width: 100%;
  }
  .file-search-icon {
    position: absolute;
    inset: 6px auto auto 10px;
    z-index: 1;
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    color: var(--cle-placeholder);
    pointer-events: none;
  }
  .file-filter {
    width: 100%;
    height: 28px;
    padding: 0 10px 0 30px;
    color: var(--cle-ink);
    caret-color: var(--cle-focus);
    background: var(--cle-input);
    border: 1px solid var(--cle-rule);
    border-radius: 10px;
    outline: none;
    font: inherit;
    line-height: 26px;
  }
  .file-filter::placeholder { color: var(--cle-placeholder); opacity: 1; }
  .file-search:focus-within .file-filter {
    border-color: var(--cle-focus);
    box-shadow: 0 0 0 1px var(--cle-focus);
  }
  .file-search:focus-within .file-search-icon { color: var(--cle-focus); }
  .file-filter::-webkit-search-cancel-button { opacity: .58; cursor: pointer; }

`;
