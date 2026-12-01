# Connecteur Claude ↔ Exchange OVH

Une extension **Claude Desktop** (`.mcpb`) qui permet à Claude de **lire, classer et trier** une
boîte mail Exchange hébergée chez OVHcloud. Elle a été faite pour les boîtes AVERE / AVENCO
(`ex3.mail.ovh.net`).

Chaque personne installe l'extension sur son poste et la configure avec **sa propre** adresse et
**son propre** mot de passe. Il n'y a pas de serveur central : l'extension tourne sur
l'ordinateur et ne parle qu'au serveur Exchange d'OVH.

> Le connecteur Microsoft 365 officiel ne convient pas : il passe par Microsoft Graph, qui ne
> fonctionne qu'avec les boîtes hébergées chez Microsoft.

## Ce que Claude peut faire

| Outil | Rôle |
|---|---|
| `list_folders` | Lister les dossiers (chemin, nombre de mails, non lus) |
| `search_messages` | Rechercher par texte, expéditeur, période, lu / non lu, catégorie, suivi ; résumés paginés |
| `get_message` | Lire un mail en texte brut (20 000 caractères max), avec la liste des pièces jointes |
| `list_categories` | Lister les catégories existantes de la boîte |
| `move_messages` | Déplacer des mails (100 max par opération) |
| `create_folder` | Créer un sous-dossier |
| `set_categories` | Ajouter ou retirer des catégories **existantes** |
| `set_read_state` | Marquer comme lu / non lu |
| `set_flag` | Poser, terminer ou retirer un indicateur de suivi |

## Ce que Claude ne peut pas faire, volontairement

- **Envoyer**, répondre, transférer ou créer un brouillon : aucun outil ne le permet.
- **Supprimer** un mail. Les déplacements vers *Éléments supprimés*, *Courrier indésirable*,
  *Boîte d'envoi* et leurs sous-dossiers sont refusés. Si le dossier *Éléments supprimés* ne
  peut pas être identifié avec certitude, tous les déplacements sont refusés.
- **Créer des catégories** ou modifier la liste des catégories de la boîte.
- Ouvrir le contenu des pièces jointes, ou accéder à la boîte de quelqu'un d'autre.

## Installation (utilisateurs)

Voir le [guide d'installation](docs/guide-installation.md). En bref :

1. Installer [Claude Desktop](https://claude.ai/download) (un abonnement Claude est nécessaire).
2. Double-cliquer sur `exchange-mcp.mcpb` et accepter l'avertissement « extension non signée ».
3. Saisir son adresse e-mail et le mot de passe de sa boîte.

Le fichier `.mcpb` est aussi proposé au téléchargement dans la FAQ du CRM EzCrm.

## Sécurité

- **Mot de passe** : il est déclaré `sensitive` dans le manifeste, donc Claude Desktop le range
  dans le trousseau du système. Il n'apparaît dans aucun log, aucun message d'erreur et aucun
  résultat d'outil.
- **Serveur** : l'adresse EWS doit être en `https` sur un hôte `*.mail.ovh.net`, sinon
  l'extension refuse de démarrer. Il n'y a pas d'Autodiscover, pour ne jamais envoyer le mot de
  passe à un autre hôte.
- **Authentification NTLMv2** : le serveur OVH refuse l'authentification Basic. Après un premier
  refus du mot de passe, l'extension ne retente plus la connexion, pour ne pas bloquer le compte.
  Modifier les réglages de l'extension la redémarre.
- **Données** : le contenu des mails que Claude lit est envoyé à Anthropic pour être traité,
  comme tout ce qu'on écrit à Claude.

## Développement

Il faut Node.js 20 ou plus.

```bash
npm install
npm test            # tests unitaires (réponses EWS simulées, aucun accès réseau)
npm run typecheck
```

### Tester la connexion sur une vraie boîte

```bash
npm run probe
```

Le script demande l'adresse puis le mot de passe, en saisie masquée. Il affiche les méthodes
d'authentification proposées par le serveur, le résultat de la connexion NTLM, la version
d'Exchange et le nombre de mails de la boîte de réception. Il est en lecture seule.

### Construire l'extension

```bash
npm run pack
```

Cette commande produit `exchange-mcp.mcpb` (environ 380 Ko) : le manifeste, l'icône et un seul
fichier `server/index.js` regroupé par esbuild, sans `node_modules`. `.mcpbignore` liste ce qui
reste en dehors du paquet.

### Publier une nouvelle version

1. Mettre à jour le numéro de version dans **`package.json` et `manifest.json`**.
2. Lancer `npm test` puis `npm run pack`.
3. Copier `exchange-mcp.mcpb` dans le CRM, sous `public/downloads/claude-messagerie-exchange.mcpb`,
   puis redéployer le CRM.
4. Prévenir les collègues : un double-clic sur le nouveau fichier remplace l'ancienne version.

## Architecture

```
src/
  server.ts          point d'entrée MCP (stdio)
  tools.ts           déclaration des 9 outils (schémas zod, annotations lecture/écriture)
  config.ts          lecture et validation de EWS_EMAIL / EWS_PASSWORD / EWS_URL
  errors.ts          erreurs (jamais d'identifiants dans les messages)
  text.ts            HTML → texte, troncature
  ews/
    transport.ts     HTTP + NTLMv2 sur une connexion keep-alive par requête
    ntlm.ts          messages NTLM (MS-NLMP), MD4 via js-md4
    soap.ts          enveloppe SOAP, échappement XML, lecture des réponses
    folders.ts       arborescence, résolution par chemin ou id, dossiers protégés
    messages.ts      recherche (restrictions EWS) et lecture
    mutations.ts     déplacement, lu / non lu, suivi
    categories.ts    liste des catégories (lecture seule) et pose de catégories
scripts/probe.ts     test de connexion manuel
tests/               tests Vitest et réponses EWS simulées (tests/fixtures)
```

Chaque module EWS reçoit un `SoapTransport` injecté, ce qui permet de tester toutes les requêtes
sans réseau. Les choix de conception sont détaillés dans
[docs/superpowers/specs](docs/superpowers/specs/2026-12-01-exchange-mcp-design.md).

## Limites connues

- Testé sur Mac avec Exchange 2019 (15.2) chez OVH, pas encore sur Windows.
- Une recherche dans le texte (`text`) d'un très gros dossier peut dépasser le délai de 30 s.
- Chaque opération ouvre une nouvelle connexion avec une poignée de main NTLM : c'est correct,
  mais un peu lent.
- Les catégories s'affichent dans Outlook et le webmail OVH, pas forcément dans Apple Mail ni
  eM Client.
