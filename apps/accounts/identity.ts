// A suggested label only. The verified address remains visible as the identity.
export function suggestedName(email: string) {
  const local = email.split("@")[0].split("+")[0];
  return local.split(/[._-]+/).filter(Boolean).map(part =>
    part.charAt(0).toUpperCase() + part.slice(1)
  ).join(" ").slice(0, 80) || "NamiCut user";
}
