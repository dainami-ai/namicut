// Keep these exact import aliases in sync with the filenames shipped in the app.
export const samplePhotos = ["Oat.jpg", "Orchid.jpg", "Ocean.jpg"];
export const sampleFiles = samplePhotos.map(name => "sample/" + name);

// An open sample is only dismissible by its own approved Edit request.
export function canReveal(prepared: unknown, tab: string, confirmedAgent?: string) {
  return prepared === true || (tab === "edit" && !!confirmedAgent && prepared === confirmedAgent);
}

export function samplePrompt(library: boolean) {
  return [
    "Use only NamiCut MCP. Create a new 15-second landscape ad called Hush One for fictional headphones. Use editor_show once to show me the new timeline in Edit. If I decline or the view cannot open, keep editing in the background.",
    "Use editor_import with the current revision and files " + JSON.stringify(sampleFiles) + ". These are built-in samples.",
    ...(library ? ["Use Big Cursor and its music and sound effects from my Library if available."] : []),
    "Animate a large cursor selecting the title, then choosing Oat from the three colours. Keep the Oat photo visible as the cursor switches on noise cancellation and the sound waves settle. End with “Choose your colour”.",
    "Keep the scenes editable. Check the frames and make a preview. Use only available assets. No invented measurements, downloads, paid tools, export or publishing.",
  ].join(" ");
}
