import type { Provider, SendCode } from "./routes";

// The pinned Workers runtime rejects redirect: "error" before sending the request.
// Return redirects to the caller, where the response.ok checks reject them.
const requestOptions = () => ({signal: AbortSignal.timeout(10000), redirect: "manual" as const});

export class InvalidGrant extends Error {}

type OAuthConfig = { origin: string; issuer: string; client_id: string; client_secret: string };

export function hostedLogin({origin, issuer, client_id, client_secret}: OAuthConfig, request = fetch): Provider {
  const google = issuer === "https://accounts.google.com";
  if (!/^https:\/\/[a-z0-9.-]+$/.test(issuer)) throw Error("Expected an HTTPS issuer origin");
  const redirect_uri = origin + "/callback";
  return {
    label: google ? "Continue with Google" : undefined,
    authorize(state, challenge) {
      return (google ? issuer + "/o/oauth2/v2/auth?" : issuer + "/authorize?") + new URLSearchParams({
        client_id, redirect_uri, response_type: "code", scope: "openid email", state,
        code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
      });
    },
    async exchange(code, verifier) {
      const options = requestOptions();
      const response = await request(google ? "https://oauth2.googleapis.com/token" : issuer + "/oauth/token", {
        ...options, method: "POST", body: new URLSearchParams({
          client_id, client_secret, redirect_uri, code, code_verifier: verifier, grant_type: "authorization_code",
        }),
      });
      if (!response.ok) {
        if (response.status === 400 && (await response.json()).error === "invalid_grant") throw new InvalidGrant();
        throw Error();
      }
      const {access_token} = await response.json();
      if (typeof access_token !== "string" || !access_token) throw Error();
      const info = await request(google ? "https://openidconnect.googleapis.com/v1/userinfo" : issuer + "/userinfo", {...options, headers: {Authorization: "Bearer " + access_token}});
      if (!info.ok) throw Error();
      const {sub, email, email_verified} = await info.json();
      if (!sub || typeof sub !== "string" || typeof email !== "string" || !email || email_verified !== true) throw Error();
      return {id: issuer + "/" + sub, email};
    },
  };
}

export function mailSender(key: string, request = fetch): SendCode {
  return async (email, code) => {
    const response = await request("https://api.resend.com/emails", {
      method: "POST", ...requestOptions(),
      headers: {"Content-Type": "application/json", Authorization: "Bearer " + key},
      body: JSON.stringify({
        from: "NamiCut <login@mail.dainami.ai>", to: [email], subject: "Your NamiCut sign-in code",
        text: "Your NamiCut code is " + code + ". It expires in 10 minutes. Never share this code. If you didn’t request it, ignore this email.",
      }),
    });
    if (!response.ok) throw Error("Delivery unavailable");
  };
}
