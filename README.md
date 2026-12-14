# Billets du monde — ma collection

Application web installable (PWA) pour suivre une collection de billets de banque du monde, avec un objectif : **au moins un billet de chaque pays**.

👉 **Appli en ligne : https://karimhx4.github.io/BanknoteCollection/**
Sur Android (Chrome) : menu ⋮ → « Ajouter à l'écran d'accueil » pour l'avoir comme une appli. Elle marche ensuite hors ligne.

📱 **APK Android** : https://github.com/KarimHX4/BanknoteCollection/releases/tag/apk → `BilletsDuMonde.apk` (construit automatiquement, voir `android-app/`).

## Fonctions

- **Carte du monde** : pays possédés (vert), couverts indirectement (hachuré : pays disparu, union monétaire), manquants, hors objectif. Zoom, petits pays en pastilles, clic → fiche du pays.
- **Compteur** « X / N pays » et progression par continent. L'objectif est réglable : 193 pays de l'ONU, 195 (+ Vatican, Palestine), + États à reconnaissance limitée (Taïwan, Kosovo, Somaliland, Transnistrie…), + territoires émetteurs (Hong Kong, Jersey, Bermudes, Curaçao…).
- **Fiche pays** (depuis la carte, la liste ou la recherche) : devises actuelles et anciennes, union monétaire, conseils pour les pays sans billet propre, tous mes billets de ce pays et ceux qui le couvrent indirectement.
- **Onglet Manquants** : liste par continent avec la devise à chercher, copiable/partageable (pratique en bourse aux collections).
- **Quatre types de billets** : devise actuelle, ancienne devise (franc, peseta, mark… : compte pour le pays), pays disparu ou ancien nom (URSS, Yougoslavie, Zaïre, Ceylan… ; 40 entités + « autre »), fantaisie / souvenir / spécimen.
- **Photo** recto/verso avec **reconnaissance automatique** :
  - gratuite et hors ligne : lecture du texte (OCR Tesseract) en 26 écritures (latin, cyrillique, grec, arabe/persan, hébreu, chinois simplifié et traditionnel, japonais, coréen, devanagari, bengali, gurmukhi, gujarati, oriya, tamoul, télougou, kannada, malayalam, cingalais, thaï, lao, khmer, birman, géorgien, arménien, éthiopien), avec détection automatique de l'écriture ; recherche des noms de pays et des banques centrales tels qu'imprimés ; année et valeur devinées (chiffres arabes, indiens, thaïs… convertis) ;
  - facultative : clé API **Gemini** gratuite (Réglages) pour identifier pays, valeur, année, référence Pick, même en écriture non latine.
- **Saisie manuelle** complète : valeur, devise, année, Pick, état (UNC → P), n° de série, quantité (doublons), date/provenance/prix d'achat, « à échanger », remarques.
- **5 thèmes visuels** (Réglages → Apparence) : Classique, Gravure, Atlas ancien, Épuré, Album.
- **Collection** : statistiques, filtres (type, doublons/échanges), recherche, tri.
- **Sauvegarde** : export/import JSON (avec ou sans photos), export CSV (Excel). Les données restent dans le navigateur de l'appareil.

## Technique

HTML/CSS/JS sans compilation. `d3` + `topojson` (carte Natural Earth 1:50m via world-atlas), Tesseract.js (OCR, fichiers locaux dans `lib/tesseract`), IndexedDB pour les billets et photos.
Le référentiel `js/data.js` est généré par `scripts/gen_data.py` (pycountry, CLDR/Babel) à partir de `world-atlas`.
