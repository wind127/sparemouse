// Only reviewed files may leave the checkout. Keep local links usable after extraction.
export const guides = [
  'CONTRIBUTING.md', 'SECURITY.md', 'docs/design.md', 'docs/desktop.md', 'docs/evaluation.md',
  'docs/launch.md', 'docs/mcp.md', 'docs/network.md', 'docs/prompts.md', 'docs/quickstart.zh-CN.md',
  'docs/research.md', 'docs/roadmap.md', 'docs/team.md', 'docs/team-evaluation.md', 'docs/windows.md',
  'docs/windows-native.md',
];

export const evidence = [
  'docs/assets/hero.gif', 'docs/assets/hero.zh-CN.gif',
  'docs/assets/budget-editor.jpg', 'docs/assets/budget-scout.jpg', 'docs/results/codex-0.3.1.json',
  'docs/assets/board.png', 'docs/assets/demo.gif', 'docs/assets/demo.zh-CN.gif',
  'docs/assets/desktop.jpg', 'docs/assets/handoff.png', 'docs/assets/team.gif', 'docs/assets/team.zh-CN.gif',
  'docs/assets/codex-editor.jpg', 'docs/assets/codex-scout.jpg', 'docs/assets/desktop-sheet.jpg',
  'docs/results/full-eval.json', 'docs/results/windows-active.json', 'docs/results/windows-control.json',
  'docs/results/browser-0.2.0.json', 'docs/results/windows-active-0.2.0.json',
  'docs/results/browser-0.3.0.json', 'docs/results/windows-active-0.3.0.json',
  'docs/results/windows-memory-0.3.0.json', 'docs/results/mixed-0.3.0.json',
  'docs/results/edge-mcp-0.3.0.json', 'docs/results/edge-0.3.0.json',
  'docs/results/team-0.3.0.json', 'docs/results/codex-0.3.0.json', 'docs/results/desktop-0.3.0.json',
  'docs/results/links-0.3.1.json',
  'docs/results/browser-0.4.0.json', 'docs/results/team-0.4.0.json',
  'docs/results/launch-0.4.0.json', 'docs/results/mixed-0.4.0.json',
];

export function renderGuide(markdown, pkg) {
  const repo = pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '');
  const source = repo + '/blob/v' + pkg.version + '/';
  return markdown.replace(/\]\(\.\.\/(?=(?:scripts|test|\.github)\/)/g, '](' + source);
}

export function atRoot(windowsGuide) {
  return windowsGuide.replace(/\]\((?!https?:|#)/g, '](docs/');
}
