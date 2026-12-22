<#import "template.ftl" as layout>
<#import "password-commons.ftl" as passwordCommons>

<@layout.registrationLayout; section>
  <#if section = "header">
    Passkey einrichten
  <#elseif section = "form">
    <div class="kr-registration">
      <p>Du richtest einen Passkey für <strong>${username}</strong> ein.</p>
      <#if authenticatorAttachment == "cross-platform">
        <p class="kr-provider">Die Anmelderegel erlaubt ausschließlich externe Sicherheitsschlüssel oder ein anderes Gerät. Für 1Password auf diesem Gerät muss die Administration die Passkey-Regel in Keycloak prüfen.</p>
      <#else>
        <div class="kr-provider">
          <strong>Mit 1Password speichern</strong>
          <p>Tippe auf „Auf diesem Gerät speichern“. Wähle 1Password und den passenden Login im Tresor. Bestätige das Speichern.</p>
          <details id="kr-provider-help">
            <summary>1Password fehlt auf dem iPhone oder iPad?</summary>
            <ol>
              <li>Öffne „Einstellungen → Allgemein → Automatisch ausfüllen &amp; Passwörter“.</li>
              <li>Aktiviere „Passwörter und Passkeys automatisch ausfüllen“ und wähle 1Password als Anbieter.</li>
              <li>Öffne 1Password, entsperre deinen Tresor und versuche es erneut in Safari.</li>
            </ol>
          </details>
        </div>
      </#if>
      <form id="register" action="${url.loginAction}" method="post">
        <#list ["clientDataJSON", "attestationObject", "publicKeyCredentialId", "authenticatorLabel", "transports", "authenticatorAttachment", "error"] as field>
          <input type="hidden" name="${field}" id="${field}"/>
        </#list>
        <@passwordCommons.logoutOtherSessions/>
        <#if authenticatorAttachment != "cross-platform">
          <button id="registerWebAuthn" type="button" disabled>Auf diesem Gerät speichern</button>
        </#if>
        <#if authenticatorAttachment != "platform">
          <button id="registerWebAuthnOther" type="button" disabled>QR-Code oder Sicherheitsschlüssel</button>
        </#if>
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
      import { setupRegistration } from "${url.resourcesPath}/js/passkey-registration.js?v=2";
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
