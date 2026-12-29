# Foto Editor

Foto-editor voor Windows met lagen, selecties, retouche, tekst en filters.

Download `FotoEditor.exe` bij [Releases](https://github.com/ThijsVos123/foto-editor/releases/latest). Installeren is niet nodig.

## Zelf bouwen

    npm install
    npm start        # starten tijdens het ontwikkelen
    npm run build    # maakt release/FotoEditor.exe

## Nieuwe versie uitbrengen

1. Zet het nieuwe nummer in `package.json` en beschrijf de wijzigingen in `CHANGELOG.md`.
2. Commit, maak een tag en push: `git tag v0.3.1`, `git push origin main v0.3.1`.
3. GitHub bouwt de exe en zet hem bij Releases. Het programma ziet hem daarna vanzelf.
