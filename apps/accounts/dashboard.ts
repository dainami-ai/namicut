const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export type Device = { id: string; platform: string; linked: number };
export type Link = { platform: string; challenge: string; port: string; state: string; expires: number };

export function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · NamiCut</title>
<link rel="icon" href="/mark.svg"><link rel="stylesheet" href="/account.css"></head>
<body><main><img class="brand" src="/mark.svg" alt="NamiCut" width="72" height="72">
<section><h1>${title}</h1>${body}</section></main></body></html>`;
}

export const form = (path: string, button: string, value = "", primary = false) =>
  `<form method="post" action="${path}"><button name="value" value="${escape(value)}"${primary ? ' class="primary"' : ''}>${button}</button></form>`;

export function dashboard(email: string, devices: Device[], link?: Link) {
  const identity = `<div class="row"><strong>${escape(email)}</strong>${form("/logout", "Sign out")}</div>`;
  if (link) return page("Connect desktop", `${identity}
    <p>Check this code against NamiCut on ${escape(link.platform)}.</p>
    <code>${escape(link.challenge.slice(0, 6))}</code>
    <div class="actions">${form("/allow", "Connect desktop", link.state, true)}${form("/deny", "Cancel", link.state)}</div>`);
  return page("Your account", `${identity}<h2>Linked devices</h2>${devices.length ? devices.map(d =>
    `<div class="row"><div><strong>NamiCut · ${escape(d.platform)}</strong><p>Linked ${new Date(d.linked).toLocaleDateString("en-GB", {dateStyle: "medium", timeZone: "UTC"})}</p></div>${form("/revoke", "Disconnect", d.id)}</div>`
  ).join("") : "<p>No devices connected. Sign in from Settings in NamiCut to link this computer.</p>"}`);
}

export const css = `
*{box-sizing:border-box}
body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px 16px;
  background:var(--color-bg);color:var(--color-text);font:15px/1.5 system-ui;color-scheme:dark}
main{width:min(100%,432px);min-width:0;background:var(--color-panel);padding:clamp(20px,6vw,36px);
  border:1px solid var(--color-border);border-radius:20px;box-shadow:0 20px 64px var(--black-a25)}
.brand{display:block;margin:-14px auto -2px}
h1{font-size:24px;line-height:1.3;letter-spacing:-.6px;text-align:center;margin:0 0 26px;color:var(--gray-31)}
h2{margin:24px 0 12px;font-size:16px}
strong{overflow-wrap:anywhere;font-size:14px}
p{margin:4px 0;color:var(--color-text-2);font-size:14px}
.row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:16px 0;border-top:1px solid var(--color-border)}
.row form{flex:none;width:112px}
.actions{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:24px}
button,input{display:block;width:100%;min-height:46px;padding:10px 12px;border-radius:10px;
  border:1px solid var(--gray-15);background:var(--color-field);color:var(--gray-31);font:inherit}
button{cursor:pointer;font-size:14px;font-weight:600}
button:hover{background:var(--color-hover)}
button.primary{border-color:transparent;background:var(--accent);color:var(--gray-0)}
button.primary:hover{background:color-mix(in oklab,var(--accent) 88%,var(--white))}
form[action="/login"] button{display:flex;align-items:center;justify-content:center;gap:10px;
  background:var(--white);color:var(--gray-10);border-color:transparent;font-weight:550}
form[action="/login"] button:hover{background:var(--gray-30)}
.divider{display:flex;gap:14px;align-items:center;color:var(--color-text-2);font-size:13px;margin:20px 0}
.divider::before,.divider::after{content:"";flex:1;height:1px;background:var(--color-border-strong)}
.email{display:grid;gap:16px}
.email + form{margin-top:12px}
label{font-size:14px;font-weight:500}
input{background:var(--color-bg);margin-top:8px;font-size:16px;font-weight:400}
input::placeholder{color:var(--gray-21)}
:focus-visible{outline:2px solid var(--color-text);outline-offset:3px}
section > p + form,section > a{margin-top:20px}
section > a{display:block;text-align:center;padding:11px 12px;background:var(--color-field);color:var(--gray-31);
  border:1px solid var(--gray-15);border-radius:10px;font-size:14px;font-weight:600;text-decoration:none}
section > a:hover{background:var(--color-hover)}
code{display:block;text-align:center;font-size:26px;letter-spacing:5px;margin:18px 0;padding:12px;background:var(--color-bg);border-radius:10px}
@media(max-width:400px){
  .actions{grid-template-columns:1fr}
  .row{flex-direction:column;align-items:stretch}
  .row form{width:100%}
}
`;

export function signIn(provider: string | undefined, email: boolean) {
  const icon = provider === "Continue with Google" ? '<img src="/google.png" alt="" width="22" height="22">' : "";
  return (provider ? form("/login", icon + escape(provider)) : "") +
    (provider && email ? '<div class="divider">or</div>' : "") + (email ? emailForm(false) : "");
}

export function emailForm(verify: boolean) {
  const field = verify
    ? '<label>8-digit code<input name="value" inputmode="numeric" maxlength="8" autocomplete="one-time-code" pattern="[0-9]{8}" required></label>'
    : '<label>Email address<input name="value" type="email" placeholder="you@example.com" autocomplete="email" maxlength="254" required></label>';
  return '<form class="email" method="post" action="' + (verify ? '/verify' : '/email') + '">' + field +
    '<button class="primary">' + (verify ? 'Verify email' : 'Send sign-in code') + '</button></form>' +
    (verify ? form("/logout", "Use another email") : "");
}
