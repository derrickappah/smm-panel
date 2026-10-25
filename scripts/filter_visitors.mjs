import fs from 'fs';

const data = JSON.parse(fs.readFileSync('active_users_today_2026-10-24.json', 'utf8'));

const directVisitors = [];
const passiveOnly = [];

data.forEach(u => {
  const sources = u.activity_sources.split('; ');
  const isDirect = sources.some(s => 
    s.includes('Device Active') ||
    s.includes('Site Visit') ||
    s.includes('Login') ||
    s.includes('login') ||
    s.includes('New Account') ||
    s.includes('Placed Order') ||
    s.includes('order_placed') ||
    s.includes('deposit_initiated') ||
    s.includes('secure_deposit') ||
    s.includes('deposit_created')
  );

  if (isDirect) {
    directVisitors.push(u);
  } else {
    passiveOnly.push(u);
  }
});

console.log('Confirmed Direct Site Visitors Today:', directVisitors.length);
const directWithPhone = directVisitors.filter(u => u.phone_number && u.phone_number.trim() !== '');
console.log('Direct Visitors with phone:', directWithPhone.length);
console.log('Passive-only account updates (cron/order status):', passiveOnly.length);

fs.writeFileSync('site_visitors_today_2026-10-24.json', JSON.stringify(directVisitors, null, 2));

function escapeCsv(val) {
  if (val === null || val === undefined) return '""';
  return '"' + String(val).replace(/"/g, '""') + '"';
}

const header = ['Name', 'Phone Number', 'Email', 'Last Activity (UTC)', 'Visit / Action Types'];
const rows = directVisitors.map(u => [
  escapeCsv(u.name),
  escapeCsv(u.phone_number),
  escapeCsv(u.email),
  escapeCsv(u.last_activity),
  escapeCsv(u.activity_sources)
].join(','));
fs.writeFileSync('site_visitors_today_2026-10-24.csv', [header.join(','), ...rows].join('\n'));

console.log('Saved site_visitors_today_2026-10-24.csv successfully.');
