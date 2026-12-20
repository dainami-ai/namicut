const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export type Device = { id: string; platform: string; linked: number };
export type Link = { platform: string; challenge: string; port: string; state: string; expires: number };

export function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · NamiCut</title>
<link rel="stylesheet" href="/account.css"></head>
<body><main><header><img src="/mark.svg" alt="" width="32" height="32">NamiCut</header>
<section><h1>${title}</h1>${body}</section></main></body></html>`;
}

export const form = (path: string, button: string, value = "", primary = false) =>
  `<form method="post" action="${path}"><button name="value" value="${escape(value)}"${primary ? ' class="primary"' : ''}>${button}</button></form>`;

export function dashboard(email: string, devices: Device[], link?: Link) {
  const identity = `<div class="row"><strong>${escape(email)}</strong>${form("/logout", "Sign out")}</div>`;
  if (link) return page("Connect desktop", `${identity}
    <p>Confirm that this code matches the one in NamiCut on ${escape(link.platform)}.</p>
    <code>${escape(link.challenge.slice(0, 6))}</code>
    <div class="actions">${form("/allow", "Connect desktop", link.state, true)}${form("/deny", "Cancel", link.state)}</div>`);
  return page("Your account", `${identity}<h2>Linked devices</h2>${devices.length ? devices.map(d =>
    `<div class="row"><div><strong>NamiCut · ${escape(d.platform)}</strong><p>Linked ${new Date(d.linked).toUTCString()}</p></div>${form("/revoke", "Disconnect", d.id)}</div>`
  ).join("") : "<p>No devices connected. Sign in from Settings in NamiCut to link this computer.</p>"}`);
}

export const css = `
*{box-sizing:border-box}body{margin:0;background:var(--color-bg);color:var(--color-text);font:15px/1.5 system-ui}
main{width:min(560px,92%);margin:9vh auto}header,.row,.actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header{font-size:21px;font-weight:650;margin-bottom:24px}section{background:var(--color-raised);padding:clamp(18px,5vw,32px);border:1px solid var(--color-border);border-radius:18px}
h1{font-size:24px;letter-spacing:-.6px;margin:0 0 18px}h2{margin:28px 0 8px;font-size:16px}
strong{overflow-wrap:anywhere}p{margin:5px 0;color:var(--color-text-2);font-size:14px}
.row{justify-content:space-between;padding:16px 0;border-top:1px solid var(--color-border)}
.actions{margin-top:22px}button,a{color:var(--color-text);font:inherit;font-size:14px}
button{background:var(--color-field);border:1px solid var(--color-border-strong);border-radius:8px;padding:8px 14px;cursor:pointer}
button:hover{background:var(--color-hover)}button.primary{background:var(--accent);color:var(--gray-0);font-weight:600}
.email{display:grid;gap:12px;margin:20px 0;padding-top:18px;border-top:1px solid var(--color-border)}
input{display:block;background:var(--color-field);color:var(--color-text);border:1px solid var(--color-border-strong);padding:10px 12px;font:inherit;border-radius:8px;width:100%;margin-top:6px}
button:focus-visible{outline:2px solid var(--color-text)}code{display:block;letter-spacing:5px;font-size:28px;margin:18px 0}
`;

export function emailForm(verify: boolean) {
  const field = verify
    ? '<label>8-digit code<input name="value" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" required></label>'
    : '<label>Email address<input name="value" type="email" autocomplete="email" maxlength="254" required></label>';
  return '<form class="email" method="post" action="' + (verify ? '/verify' : '/email') + '">' + field +
    '<button>' + (verify ? 'Verify email' : 'Send sign-in code') + '</button></form>' +
    (verify ? form("/logout", "Use another email") : "");
}
