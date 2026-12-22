<#import "template.ftl" as layout>
<#import "password-commons.ftl" as passwordCommons>

<@layout.registrationLayout; section>
  <#if section = "header">
    Passkey einrichten
  <#elseif section = "form">
    <div class="kr-registration">
      <p>Du richtest einen Passkey für <strong>${username}</strong> ein.</p>
      <div class="kr-provider">
        <strong>Mit 1Password speichern</strong>
        <p>Wähle im nächsten Dialog 1Password und dann den passenden Login im Tresor. Tippe auf „Sichern“ und warte hier auf die Bestätigung.</p>
        <details>
          <summary>Hilfe für iPhone und iPad</summary>
          <p>Aktiviere 1Password unter „Einstellungen → Allgemein → Automatisch ausfüllen &amp; Passwörter“. Prüfe, ob du im gewählten Tresor Einträge speichern kannst.</p>
          <p>Gibt es dort bereits einen passenden Passkey, teste zuerst „Anmelden mit Passkey“. Behalte den vorhandenen Eintrag.</p>
        </details>
      </div>
      <form id="register" action="${url.loginAction}" method="post">
        <#list ["clientDataJSON", "attestationObject", "publicKeyCredentialId", "authenticatorLabel", "transports", "authenticatorAttachment", "error"] as field>
          <input type="hidden" name="${field}" id="${field}"/>
        </#list>
        <@passwordCommons.logoutOtherSessions/>
        <button id="registerWebAuthn" type="button" disabled>Passkey erstellen</button>
      </form>
      <p id="kr-passkey-status" role="status" aria-live="polite">Falls die Schaltfläche inaktiv bleibt, öffne Kundenraum erneut in Safari oder Chrome über HTTPS.</p>
      <#if !isSetRetry?has_content && isAppInitiatedAction?has_content>
        <form action="${url.loginAction}" method="post">
          <button type="submit" id="cancelWebAuthnAIA" name="cancel-aia" value="true">Abbrechen</button>
        </form>
      </#if>
    </div>
    <script type="module">
      <#outputformat "JavaScript">
      import { setupRegistration } from "${url.resourcesPath}/js/passkey-registration.js";
      setupRegistration({
        rpId: ${rpId?c},
        rpName: ${rpEntityName?c},
        challenge: ${challenge?c},
        userId: ${userid?c},
        username: ${username?c},
        algorithms: [<#list signatureAlgorithms as alg>${alg?c},</#list>],
        attachment: ${authenticatorAttachment?c},
        attestation: ${attestationConveyancePreference?c},
        userVerification: ${userVerificationRequirement?c},
        residentKey: ${residentKey?c},
        requireResidentKey: ${requireResidentKey?c},
        excludedIds: ${excludeCredentialIds?c},
        timeout: ${createTimeout?c}
      });
      </#outputformat>
    </script>
  </#if>
</@layout.registrationLayout>
