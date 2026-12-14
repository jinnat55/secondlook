// Content Credentials (C2PA). The 9 MB reader is only loaded when a file actually carries a manifest.
export async function readCredentials(file) {
  const [{ createC2pa, Reader }, { default: wasmSrc }] = await Promise.all([
    import('@contentauth/c2pa-web'),
    import('@contentauth/c2pa-web/resources/c2pa.wasm?url'),
  ]);
  const c2pa = await createC2pa({ wasmSrc });
  const reader = await Reader.fromBlob(c2pa, file.type, file);
  if (!reader) return null;
  try {
    const store = await reader.manifestStore();
    const all = JSON.stringify(store.manifests || {});
    const active = store.manifests?.[store.active_manifest];
    return {
      signer: active?.signature_info?.issuer || null,
      valid: store.validation_state === 'Valid' || store.validation_state === 'Trusted',
      aiSource: /trainedAlgorithmicMedia/i.test(all),
      cameraSource: /digitalsourcetype\/digitalCapture/i.test(all),
    };
  } finally {
    await reader.free();
  }
}
