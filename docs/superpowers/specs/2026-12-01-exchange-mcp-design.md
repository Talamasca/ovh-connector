# Connecteur Claude ↔ Exchange OVH (AVERE / AVENCO) — design

Date : 2026-12-01 · Statut : brouillon, à valider par Reginald

## Intention

Permettre à chaque collaborateur d'AVERE / AVENCO qui le souhaite de brancher Claude sur
**sa propre boîte mail** Exchange hébergée par OVHcloud (`ex3.mail.ovh.net`, domaines
`avere.pro` et `avenco.pro`) pour **lire, classer et trier** ses mails.

Pourquoi : aucun connecteur existant ne convient. Le connecteur Microsoft 365 passe par
Microsoft Graph, qui ne fonctionne qu'avec les boîtes hébergées chez Microsoft. Le
registre de connecteurs ne propose rien pour Exchange on-premise ou hébergé, ni pour
IMAP.

## Objectifs

- Un collaborateur installe le connecteur en quelques clics, sans compétence technique,
  sur Windows 11 (la majorité) ou sur Mac.
- Claude peut rechercher et lire les mails, voir l'arborescence des dossiers, déplacer
  des mails, créer des dossiers, poser ou retirer des catégories Exchange, marquer comme
  lu / non lu et poser un indicateur de suivi.
- Ce que Claude fait est stocké dans la boîte Exchange elle-même, donc visible dans tous
  les clients qui la lisent. Dans Outlook et le webmail OVH : mêmes dossiers,
  mêmes catégories, mêmes indicateurs. Dans eM Client et Apple Mail, les dossiers, l'état
  lu / non lu et l'indicateur apparaissent ; les catégories Exchange n'y apparaissent pas
  forcément (Apple Mail ne les affiche pas). Call de Claude, à mentionner dans le guide.

## Non-objectifs (v1)

- Envoyer, répondre ou transférer des mails ; créer des brouillons.
- Calendrier, contacts, tâches.
- Boîtes partagées et délégations.
- Règles de boîte de réception côté serveur.
- claude.ai web et mobile : le connecteur fonctionne dans **Claude Desktop uniquement**.

## Anti-objectifs (échec même si « ça marche »)

- **Perte d'un mail.** Le connecteur n'a aucune opération de suppression : ni
  définitive, ni vers la corbeille.
- **Mot de passe exposé** : en clair sur le disque, dans un log ou dans une réponse
  d'outil, ou envoyé ailleurs qu'au serveur Exchange OVH.
- **Accès à la boîte d'un autre** : chaque installation n'accède qu'à la boîte de la
  personne qui l'a configurée.
- **Saturation du contexte de Claude** : un outil qui renvoie 500 corps de mails HTML
  bruts d'un coup.

## Contraintes

- Exchange hébergé par OVHcloud, pas Microsoft 365, donc pas de Graph ni d'OAuth
  Microsoft. Authentification par adresse et mot de passe sur EWS en HTTPS.
- L'Autodiscover fonctionne, mais l'extension ne l'utilise pas (call de Claude, au
  moment du plan) : l'URL EWS est `https://ex3.mail.ovh.net/EWS/Exchange.asmx` par
  défaut, modifiable dans les réglages, et doit être sur `*.mail.ovh.net`. Ainsi le mot de
  passe n'est jamais envoyé à un autre serveur (le domaine racine est chez Wix).
- La distribution se fait par une **extension Claude Desktop** (`.mcpb`) : un fichier
  que le collaborateur ouvre et que Claude Desktop installe.
- Les utilisateurs sont non techniques. On ne peut pas leur demander d'installer Python,
  Node ou quoi que ce soit d'autre.
- La migration vers Microsoft 365 ou vers un autre fournisseur est à l'étude. L'outil doit
  rester petit et bon marché à maintenir, pas devenir une plateforme.

## Approches envisagées

| | Approche | Atouts | Limites |
|---|---|---|---|
| **A (retenue)** | Extension Claude Desktop locale (`.mcpb`), un serveur MCP qui tourne sur le poste de chaque collaborateur | Pas de serveur à héberger. Le mot de passe reste sur le poste, dans le coffre du système (sur Windows et macOS). Si un poste est compromis, une seule boîte est exposée. | Claude Desktop uniquement. Chaque mise à jour doit être réinstallée sur chaque poste. |
| B | Serveur central HTTPS ajouté comme connecteur personnalisé dans claude.ai | Fonctionne aussi sur le web et sur mobile. | Il faut l'héberger, gérer une authentification par utilisateur et y conserver les accès Exchange de tous : cible sensible, beaucoup d'effort pour un outil peut-être temporaire. |

**Choix de Reginald : A.**

Protocole, choix de Claude : **EWS plutôt qu'IMAP.** IMAP permet seulement de déplacer et
de marquer. Les catégories de couleur Exchange et l'indicateur de suivi Exchange n'existent
vraiment qu'en EWS, et « classer » en dépend.

## Décisions prises

- **Périmètre fonctionnel** : lire, classer, trier. Aucun envoi, aucune suppression.
- **Distribution** : extension `.mcpb` pour Claude Desktop, Windows et Mac. Les
  collaborateurs ont des **abonnements Claude individuels** (pas de Team / Enterprise) :
  pas de console d'administration ni de déploiement central. Chacun installe le fichier
  à la main, Claude Desktop affiche un avertissement car l'extension n'est pas signée, et
  chaque mise à jour se réinstalle à la main. Le guide d'installation couvre
  l'installation, l'avertissement et la mise à jour.
- **Catégories : uniquement celles qui existent déjà dans la boîte.** Chacun crée ses
  catégories (avec leur couleur) dans son client mail ; Claude les réutilise.
  `list_categories` est donc obligatoire, et `set_categories` refuse une catégorie
  absente de la liste en renvoyant la liste disponible. Aucune écriture dans la liste
  des catégories de la boîte.
- **Boîte de test : celle de Reginald** (`avere.pro`). Les essais commencent en lecture
  seule : Autodiscover, méthode d'authentification acceptée, version d'Exchange. Les
  essais d'écriture se font ensuite uniquement dans un dossier jetable créé pour
  l'occasion, avec l'accord de Reginald avant la première écriture.
- **Identifiants** : l'adresse mail et le mot de passe sont saisis dans l'écran de
  configuration de l'extension. Le mot de passe est déclaré `sensitive` dans le
  manifeste : Claude Desktop le stocke dans le coffre du système et le passe au serveur
  par variable d'environnement.

## Proposition technique (calls de Claude, ajustables par le builder)

- **Runtime** : TypeScript sur le runtime Node intégré à Claude Desktop (`server.type:
  "node"` dans le manifeste). Aucune installation n'est requise côté utilisateur, ce qui
  exclut Python.
- **Client EWS** : appels SOAP directs avec `fetch` et un parseur XML léger, plutôt que
  la bibliothèque `ews-javascript-api`, qui est lourde, peu maintenue et liée à des
  dépendances Node anciennes. Le builder peut revenir sur ce choix s'il le justifie.
- **Authentification** : Basic sur HTTPS. Si le serveur OVH impose NTLM, prévoir NTLM.
  À vérifier en premier, sur une vraie boîte.
- **Outils MCP (v1)** :
  - `list_folders` : l'arborescence, avec le nombre de mails et de non-lus par dossier.
  - `search_messages` : par dossier, texte, expéditeur, période, lu/non lu, catégorie et
    indicateur, avec pagination. Renvoie des résumés (id, date, expéditeur, objet, aperçu
    d'environ 200 caractères, catégories, lu, indicateur, présence de pièces jointes),
    jamais de corps complets.
  - `get_message` : un mail en texte brut (HTML converti), avec un plafond de taille et
    la liste des pièces jointes (nom, type, taille), sans leur contenu.
  - `move_messages` : plusieurs ids vers un dossier cible, par id ou par chemin.
  - `create_folder` : un sous-dossier.
  - `set_categories` : ajouter ou retirer des catégories sur plusieurs mails.
  - `set_read_state` et `set_flag` : sur plusieurs mails.
  - `list_categories` (obligatoire) : lit la liste des catégories de la boîte (nom et
    couleur), en lecture seule.
- **Annotations MCP** : `readOnlyHint` sur les outils de lecture. Les outils qui modifient
  restent non destructifs, ce qui permet à Claude Desktop de demander confirmation.
- **Garde-fous** : pas d'outil de suppression, et `move_messages` refuse « Éléments
  supprimés » et ses sous-dossiers comme cible, pour garantir l'anti-objectif « perte d'un mail ». Plafond
  d'environ 100 mails par opération groupée. Aucun log ne contient le mot de passe ou le
  corps des mails.

## Laissé au builder

- La structure du code, les tests (avec des réponses EWS enregistrées) et la chaîne de
  build du `.mcpb` (`@anthropic-ai/mcpb pack`).
- Le format exact des ids renvoyés à Claude.
- Le contenu d'un court guide d'installation pour les collaborateurs (une page, avec
  captures), à la manière des guides de la FAQ EzCrm.
