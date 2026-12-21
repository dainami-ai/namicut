import { suggestedName } from "./identity";

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export type Device = { id: string; platform: string; linked: number };
export type Link = { platform: string; challenge: string; port: string; state: string; expires: number };

export const form = (path: string, button: string, value = "", primary = false) =>
  `<form method="post" action="${path}"><button name="value" value="${escape(value)}"${primary ? ' class="primary"' : ''}>${button}</button></form>`;

const icon = (path: string) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const laptop = icon("M4 16V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10M2 17h20l-1 2a2 2 0 0 1-2 1H5a2 2 0 0 1-2-1Z");
const exit = icon("M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5");

export function page(title: string, body: string, {account = false, assets = ""} = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · NamiCut</title>
<link rel="icon" href="${assets}/mark.svg"><link rel="stylesheet" href="${assets}/account.css"></head>
<body><main class="${account ? "account" : "auth"}">
<header><span class="brand"><img src="${assets}/mark.svg" alt="" width="46" height="46">NamiCut</span>
${account ? form("/logout", exit + "Sign out") : ""}</header>
<section><h1>${title}</h1>${body}</section></main></body></html>`;
}

export function dashboard(email: string, devices: Device[], link?: Link) {
  if (link) return page("Connect desktop", `<p>Match this code with the one in NamiCut on ${escape(link.platform)}.</p>
    <code>${escape(link.challenge.slice(0, 6))}</code>
    <div class="actions">${form("/deny", "Cancel", link.state)}${form("/allow", "Connect desktop", link.state, true)}</div>
    <footer><span>${escape(email)}</span>${form("/logout", "Switch account")}</footer>`);
  const name = suggestedName(email);
  const rows = devices.map(d => `<div class="device">
    <span class="computer">${laptop}</span>
    <div><strong>NamiCut for ${escape(d.platform)}</strong>
    <p>Linked ${new Date(d.linked).toLocaleDateString("en-GB", {dateStyle: "medium", timeZone: "UTC"})}</p></div>
    ${form("/revoke", "Disconnect", d.id)}</div>`).join("");
  return page("Your account", `<div class="identity">
    <span class="avatar" aria-hidden="true">${escape(Array.from(name)[0])}</span>
    <div><strong>${escape(name)}</strong><p>${escape(email)}</p></div></div>
    <h2>Linked devices <span>${devices.length}</span></h2>
    ${rows || '<p>Sign in from Settings in NamiCut to link this computer.</p>'}`, {account: true});
}

export const css = `
*{box-sizing:border-box}
body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px 16px;
  background:radial-gradient(ellipse at 50% 0%,var(--gray-7),transparent 65%),var(--color-bg);
  color:var(--gray-30);font:14px/1.5 system-ui;color-scheme:dark}
main{width:min(100%,408px);min-width:0;background:var(--color-panel);padding:clamp(22px,6vw,36px);
  border:1px solid var(--white-a9);border-radius:20px;box-shadow:0 18px 56px var(--black-a25)}
header,.brand,footer,.identity,.device,h2,button,a{display:flex;align-items:center;gap:8px}
header,.brand,button,a{justify-content:center}
.brand{font-size:19px;font-weight:650;letter-spacing:-.65px;gap:1px;margin-left:-9px}
.brand img{display:block}
h1{font-size:25px;line-height:1.25;letter-spacing:-.7px;font-weight:620;text-align:center;margin:16px 0 24px}
p{color:var(--color-text-2);margin:0;overflow-wrap:anywhere}
.auth section>p{text-align:center;margin:-12px 0 22px}
.auth section>p:last-child{margin-bottom:0}
button,input,a{width:100%;min-height:44px;padding:10px 14px;border-radius:10px;
  border:1px solid var(--gray-15);background:var(--color-field);color:var(--gray-31);font:inherit}
button,a{cursor:pointer;font-weight:550;text-decoration:none;transition:background .14s}
button:hover,a:hover{background:var(--color-hover)}
button.primary{border-color:transparent;background:var(--accent);color:var(--gray-0)}
button.primary:hover{background:color-mix(in oklab,var(--accent) 88%,var(--white))}
form[action="/login"] button{gap:10px;background:var(--white);color:var(--gray-10);border-color:transparent}
form[action="/login"] button:hover{background:var(--gray-30)}
.divider{display:flex;gap:14px;align-items:center;color:var(--gray-22);font-size:13px;margin:20px 0}
.divider::before,.divider::after{content:"";flex:1;height:1px;background:var(--white-a10)}
.email{display:grid;gap:14px}
.email + form{margin-top:12px}
label{font-size:13px;font-weight:500}
input{background:var(--color-bg);margin-top:7px;font-size:16px;font-weight:400;line-height:1.25}
input::placeholder{color:var(--gray-21)}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.actions{display:grid;grid-template-columns:1fr 1.55fr;gap:10px}
code{display:block;text-align:center;font:600 28px/1.4 ui-monospace,monospace;letter-spacing:6px;
  margin:18px 0 24px;padding:14px;background:var(--color-bg);border-radius:10px}
footer{justify-content:space-between;margin-top:20px;font-size:13px;color:var(--color-text-2)}
footer span{overflow-wrap:anywhere}
footer button,header button,.device button{min-height:34px;padding:6px 10px;border-radius:8px;background:transparent;
  font-size:13px;line-height:20px;white-space:nowrap;border-color:var(--white-a12);color:var(--gray-27);font-weight:500}
footer button,header button{border-color:transparent}
footer form,header form{margin-right:-10px}
.account{width:min(100%,520px);padding:0 clamp(22px,5vw,32px) 32px}
.account header{justify-content:space-between;height:76px;border-bottom:1px solid var(--white-a9)}
.account h1{margin:25px 0 18px;font-size:21px;letter-spacing:-.4px;text-align:left}
.identity{gap:14px;margin-bottom:28px}
.identity strong{font-weight:600;font-size:17px;overflow-wrap:anywhere}
.avatar,.computer,h2 span{display:grid;place-items:center;flex:none}
.avatar{width:48px;height:48px;font-size:19px;font-weight:600;border-radius:50%;
  background:color-mix(in oklab,var(--accent) 17%,var(--gray-8));color:color-mix(in oklab,var(--accent) 38%,var(--white))}
h2{font-weight:550;font-size:14px;margin:0 0 12px}
h2 span{border-radius:10px;font-size:12px;color:var(--gray-25);background:var(--gray-11);padding:0 6px}
.device{display:grid;grid-template-columns:auto 1fr auto;gap:12px;border-radius:12px;background:var(--gray-8);padding:16px}
.device + .device{margin-top:8px}
.device strong{font-weight:550}
.device p{font-size:13px;margin-top:2px}
.computer{color:var(--gray-26)}
.computer svg{width:24px;height:24px}
.device button:hover{background:var(--gray-13);color:var(--white)}
@media(max-width:420px){
  .device{grid-template-columns:auto 1fr}
  .device form{grid-column:1/-1}
  .actions{grid-template-columns:1fr}
  .actions form:first-child{order:1}
  footer{flex-direction:column}
  footer form{margin:0}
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
