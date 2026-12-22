// Use the codec from Keycloak's import map. Keycloak verifies the attestation
// and owns the entire credential lifecycle. No password manager SDK is needed.
import {base64url} from 'rfc4648';

const decode = value => base64url.parse(value, {loose:true});
const encode = value => base64url.stringify(new Uint8Array(value), {pad:false});
const specified = value => value && value !== 'not specified';

function creationOptions(policy, attachment) {
  // Request the selected authenticator explicitly. A generic chooser can
  // otherwise offer only a QR code or a roaming key on the first attempt.
  const selection = {authenticatorAttachment:attachment};
  if (specified(policy.userVerification)) selection.userVerification = policy.userVerification;
  if (specified(policy.residentKey)) selection.residentKey = policy.residentKey;
  else if (specified(policy.requireResidentKey)) selection.residentKey = policy.requireResidentKey === 'Yes' ? 'required' : 'discouraged';
  if (selection.residentKey) selection.requireResidentKey = selection.residentKey === 'required';
  const options = {
    rp:{id:policy.rpId, name:policy.rpName},
    user:{id:decode(policy.userId), name:policy.username, displayName:policy.username},
    challenge:decode(policy.challenge),
    pubKeyCredParams:(policy.algorithms.length ? policy.algorithms : [-7]).map(alg=>({type:'public-key',alg})),
    authenticatorSelection:selection,
    hints:attachment === 'platform' ? ['client-device'] : ['hybrid','security-key'],
  };
  if (specified(policy.attestation)) options.attestation = policy.attestation;
  if (policy.timeout > 0) options.timeout = policy.timeout * 1000;
  if (policy.excludedIds) options.excludeCredentials = policy.excludedIds.split(',').map(id=>({type:'public-key',id:decode(id)}));
  return options;
}

const messages = {
  NotAllowedError:'Der Dialog wurde geschlossen oder die Zeit ist abgelaufen. Prüfe den Eintrag in 1Password und versuche es bei Bedarf erneut.',
  AbortError:'Die Anfrage wurde abgebrochen. Du kannst es erneut versuchen.',
  InvalidStateError:'Für dieses Konto ist bereits ein Passkey vorhanden. Brich die Einrichtung ab und teste „Mit vorhandenem Passkey anmelden“.',
  SecurityError:'Prüfe, ob du die gewohnte HTTPS-Adresse von Kundenraum geöffnet hast.',
  NotSupportedError:'Dieser Anbieter unterstützt die angeforderte Passkey-Konfiguration nicht. Prüfe die Einstellungen von 1Password.',
};

export function setupRegistration(policy) {
  const form = document.getElementById('register');
  const choices = [
    {button:document.getElementById('registerWebAuthn'), attachment:'platform'},
    {button:document.getElementById('registerWebAuthnOther'), attachment:'cross-platform'},
  ].filter(({button,attachment})=>button && (!specified(policy.attachment) || policy.attachment === attachment));
  const status = document.getElementById('kr-passkey-status');
  const cancel = document.getElementById('cancelWebAuthnAIA');
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials?.create) {
    status.textContent = 'Dieser Browser kann hier keinen Passkey erstellen. Öffne Kundenraum direkt über HTTPS in Safari oder Chrome.';
    return;
  }
  if (!choices.length) {
    status.textContent = 'Für diese Passkey-Regel ist keine passende Speicheroption verfügbar. Bitte die Administration kontaktieren.';
    return;
  }
  const fields = form.elements;
  status.textContent = '';
  for (const {button,attachment} of choices) {
    button.disabled = false;
    button.addEventListener('click', () => register(button,attachment));
  }

  async function register(button, attachment) {
    if (button.disabled) return;
    const local = attachment === 'platform';
    for (const choice of choices) choice.button.disabled = true;
    button.textContent = 'Warte auf Bestätigung …';
    status.textContent = local
      ? 'Bestätige die Erstellung im Passwortmanager auf diesem Gerät.'
      : 'Folge dem Dialog für das andere Gerät oder den Sicherheitsschlüssel.';
    const delayed = window.setTimeout(() => {
      status.textContent = !local ? 'Bestätige die Anfrage auf dem anderen Gerät oder mit dem Sicherheitsschlüssel.'
        : 'Noch keine Antwort vom Passwortmanager. Prüfe, ob in 1Password noch ein Dialog offen ist. Wenn der Passkey dort schon vorhanden ist, teste die Anmeldung, bevor du es erneut versuchst.';
    }, 35000);
    let credential;
    try {
      // Safari requires user activation. Call WebAuthn directly from the tap,
      // with no preceding asynchronous checks or additional browser dialogs.
      credential = await navigator.credentials.create({publicKey:creationOptions(policy,attachment)});
      if (!credential) throw new DOMException('Cancelled', 'NotAllowedError');
      fields.clientDataJSON.value = encode(credential.response.clientDataJSON);
      fields.attestationObject.value = encode(credential.response.attestationObject);
      fields.publicKeyCredentialId.value = encode(credential.rawId);
      const transports = credential.response.getTransports?.();
      fields.transports.value = Array.isArray(transports) ? transports.join(',') : '';
      fields.authenticatorAttachment.value = credential.authenticatorAttachment || '';
      // A repeated default label is rejected by Keycloak after the vault has
      // already saved the key. Always assign a distinct label without prompt().
      fields.authenticatorLabel.value = 'Passkey ' + new Date().toLocaleDateString('de-DE') + ' · ' + crypto.randomUUID().slice(0,8);
      status.textContent = 'Kundenraum prüft die Registrierung …';
      if (cancel) cancel.disabled = true;
      form.requestSubmit();
    } catch (error) {
      status.textContent = credential
        ? 'Der Anbieter hat einen Passkey erstellt, aber Kundenraum konnte ihn nicht übernehmen. Prüfe den Eintrag im Tresor und teste die Anmeldung.'
        : messages[error?.name] || 'Der Passwortmanager hat die Erstellung nicht bestätigt. Prüfe deinen Tresor und versuche es erneut.';
      if (cancel) cancel.disabled = false;
      if (!credential && !local && ['NotAllowedError','NotSupportedError'].includes(error?.name)) {
        status.textContent = 'Das andere Gerät oder der Sicherheitsschlüssel hat die Anfrage nicht bestätigt.';
      }
      if (local && !credential && ['NotAllowedError','NotSupportedError'].includes(error?.name)) {
        const help = document.getElementById('kr-provider-help');
        if (help) help.open = true;
      }
      button.textContent = local ? 'Auf diesem Gerät erneut versuchen' : 'Extern erneut versuchen';
      for (const choice of choices) choice.button.disabled = false;
    } finally {
      window.clearTimeout(delayed);
    }
  }
}
