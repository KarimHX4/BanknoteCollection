# Appli Android (APK)

L'APK est construit automatiquement par GitHub Actions (`.github/workflows/apk.yml`) à chaque push sur `main`,
avec Capacitor : la page web du dépôt est embarquée telle quelle dans une appli Android (fonctionne hors ligne).

Téléchargement : onglet **Releases** du dépôt → « APK Android » → `BilletsDuMonde.apk`.

- `res/` : icônes de l'appli (copiées dans le projet Android généré).
- `debug.keystore` : clé de signature fixe, pour que chaque nouvelle version s'installe par-dessus l'ancienne sans perdre les données.
