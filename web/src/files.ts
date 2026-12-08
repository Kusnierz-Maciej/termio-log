// Saving text to a file the user picks.

/** Offer text as a file download (Save dialog where the browser has one). */
export async function saveFile(suggestedName: string, text: string, mime: string, description: string): Promise<boolean> {
  const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  const ext = suggestedName.slice(suggestedName.lastIndexOf('.'));
  if (picker) {
    let handle: FileSystemFileHandle;
    try {
      handle = await picker({ suggestedName, types: [{ description, accept: { [mime]: [ext] } }] });
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false;
      throw e;
    }
    const w = await handle.createWritable();
    await w.write(text);
    await w.close();
    return true;
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
