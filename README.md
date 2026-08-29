# mcp-dom-extract

Serveur MCP qui télécharge une page web, parse son DOM et extrait des données
précises via des sélecteurs CSS, puis retourne le résultat structuré (JSON) au client.

## Prérequis

- Node.js ≥ 20.18.1

## Installation et développement

```bash
npm install
npm run build   # compile src/ → dist/
npm run dev     # lance le serveur en watch (tsx)
npm run smoke   # test de bout en bout contre une page locale
```

## Outils exposés

### `extract_data_from_url`

Télécharge une page et extrait des valeurs via des sélecteurs CSS.

| Paramètre | Type | Description |
|---|---|---|
| `url` | string | URL absolue de la page |
| `selectors` | array | Liste `{ name, css, attribute?, multiple? }` |

- `attribute` : si présent (ex. `href`, `src`), retourne la valeur de l'attribut
  au lieu du texte.
- `multiple` : si `true`, retourne un tableau de toutes les correspondances.

### `extract_page_text`

Télécharge une page et retourne son texte lisible, optionnellement limité à un
sélecteur CSS et tronqué à `max_length` caractères.

### `inspect_page_structure`

Retourne un **plan condensé du DOM** — tags, ids, classes, échantillons de
texte tronqués, frères identiques agrégés (`count` + `samples`) — pour choisir
les sélecteurs pertinents **sans charger la page entière dans le contexte**.

| Paramètre | Défaut | Description |
|---|---|---|
| `max_nodes` | 200 | Nombre max d'entrées de l'outline |
| `max_text_length` | 40 | Longueur max de chaque échantillon |

### `discover_selectors`

Le modèle décrit ce qu'il cherche avec des **mots-clés** ; le serveur scanne le
DOM et retourne les sélecteurs candidats dont le texte correspond, avec un
échantillon. Aucune page entière n'entre dans le contexte.

```json
{
  "url": "https://example.com/produit",
  "targets": [
    { "name": "price", "keywords": ["19,99", "€", "prix"] },
    { "name": "name", "keywords": ["Widget", "produit"] }
  ]
}
```

### `probe_selectors`

Vérifie des sélecteurs à moindre coût : pour chacun, retourne le **nombre de
correspondances** et un échantillon de la première, pour affiner avant
l'extraction finale.

## Flux recommandé

1. **`discover_selectors`** (ou `inspect_page_structure`) → sélecteurs candidats
2. **`probe_selectors`** → vérification et raffinement
3. **`extract_data_from_url`** → données finales structurées

## Configuration client

### Zed (`settings.json`)

```json
{
  "mcp_servers": {
    "mcp-dom-extract": {
      "command": "npx",
      "args": ["-y", "github:VOTRE-USER/mcp-dom-extract"]
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "mcp-dom-extract": {
      "command": "npx",
      "args": ["-y", "github:VOTRE-USER/mcp-dom-extract"]
    }
  }
}
```

## Distribution depuis GitHub

Pour que `npx github:user/mcp-dom-extract` fonctionne sans étape de build côté
client, il faut **committer le dossier `dist/`** généré par `npm run build`.
Le champ `bin` de `package.json` pointe vers `dist/index.js`.

## Limites connues

- Pages rendues en JavaScript (SPA) : le contenu généré côté client n'est pas
  visible sans navigateur headless (Playwright serait un ajout futur).
- Respectez `robots.txt` et les conditions d'utilisation des sites ciblés ;
  ce serveur envoie un User-Agent identifiable et un timeout de 20 s.
- L'encodage des pages est détecté par cheerio ; les pages en charset exotique
  peuvent être mal décodées.
