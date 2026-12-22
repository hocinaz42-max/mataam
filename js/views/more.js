import { t } from '../i18n.js';

// صفحة "المزيد": باقي أقسام التطبيق
export async function renderMore(view) {
  const tiles = [
    { href: '#/insights', icon: '🔮', label: 'insTile', sub: 'insSub', color: 'green' },
    { href: '#/month', icon: '📅', label: 'navMonth', sub: 'monthSub', color: 'orange' },
    { href: '#/partners', icon: '🤝', label: 'partnersTile', sub: 'partnersSub', color: 'blue' },
    { href: '#/cash', icon: '💶', label: 'cashTile', sub: 'cashSub', color: 'green' },
    { href: '#/bank', icon: '🏦', label: 'bankTile', sub: 'bankSub', color: 'blue' },
    { href: '#/cb', icon: '💳', label: 'cbTile', sub: 'cbSub', color: 'orange' },
    { href: '#/debts', icon: '📒', label: 'debtsTile', sub: 'debtsSub', color: 'blue' },
    { href: '#/reports', icon: '📊', label: 'reportsTile', sub: 'reportsSub', color: 'purple' },
    { href: '#/tva', icon: '🏛️', label: 'navTva', sub: 'tvaSub', color: 'blue' },
    { href: '#/settings', icon: '⚙️', label: 'navSettings', sub: 'settingsSub', color: 'dark' },
  ];
  view.innerHTML = `
    <h2 class="page-title">☰ ${t('navMore')}</h2>
    <div class="tiles">
      ${tiles.map(x => `<a class="tile ${x.color} ${x.soon ? 'soon' : ''}" ${x.href ? `href="${x.href}"` : ''}>
        <span class="ic">${x.icon}</span><b>${t(x.label)}</b><small>${t(x.sub)}</small></a>`).join('')}
    </div>`;
}
