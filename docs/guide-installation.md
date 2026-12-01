# Brancher Claude sur votre boîte mail Exchange

Cette extension permet à Claude de **lire, classer et trier** votre boîte mail AVERE / AVENCO
(Exchange hébergé chez OVH). Elle fonctionne dans **Claude Desktop**, sur Windows et sur Mac.

## Ce que Claude peut faire, et ne peut pas faire

| Claude peut | Claude ne peut pas |
|---|---|
| Chercher et lire vos mails | Envoyer, répondre ou transférer un mail |
| Voir vos dossiers et en créer | Supprimer un mail, ni le mettre à la corbeille |
| Déplacer des mails d'un dossier à l'autre | Créer de nouvelles catégories |
| Poser ou retirer **vos catégories existantes** | Ouvrir le contenu des pièces jointes |
| Marquer comme lu / non lu, poser un indicateur de suivi | Accéder à la boîte d'un collègue |

Votre mot de passe reste sur votre ordinateur, dans le coffre sécurisé du système. Il n'est envoyé
qu'au serveur Exchange d'OVH.

## 1. Installer

1. Installez **Claude Desktop** si ce n'est pas déjà fait : <https://claude.ai/download>, puis
   connectez-vous avec votre compte Claude.
2. Récupérez le fichier **`exchange-mcp.mcpb`** que l'on vous a transmis.
3. **Double-cliquez** sur le fichier. Claude Desktop s'ouvre sur la fiche de l'extension
   « Messagerie Exchange (OVH) ». Si rien ne s'ouvre, allez dans **Paramètres → Extensions**
   et glissez-y le fichier.
4. Claude Desktop affiche un **avertissement** : l'extension n'est pas signée par un éditeur
   reconnu. C'est normal, elle a été faite en interne. Cliquez sur **Installer**.

## 2. Configurer

Dans la fiche de l'extension, remplissez :

- **Adresse e-mail** : votre adresse complète, par exemple `prenom.nom@avere.pro` ;
- **Mot de passe de la messagerie** : le mot de passe de votre boîte mail (celui du webmail) ;
- **Adresse du serveur** : ne touchez à rien.

Activez l'extension avec l'interrupteur, puis ouvrez une nouvelle conversation.

## 3. Exemples de demandes

- « Quels sont mes mails non lus de la semaine ? Résume-les en une ligne chacun. »
- « Range dans le dossier *Factures* tous les mails de la semaine qui contiennent une facture. »
- « Mets la catégorie *À traiter* sur les mails de clients restés sans réponse depuis lundi. »
- « Crée un dossier *Chantier Dupont* dans la boîte de réception et ranges-y les mails qui en parlent. »

Avant de modifier vos mails, Claude Desktop vous demande l'autorisation. Lisez ce qu'il propose
de faire avant d'accepter.

## Bon à savoir

- **Catégories** : Claude ne peut utiliser que les catégories qui existent déjà dans votre boîte.
  Pour en créer une, faites-le dans le webmail OVH ou dans votre logiciel de messagerie, puis
  redemandez à Claude. Les catégories s'affichent dans Outlook et le webmail ; elles
  n'apparaissent pas forcément dans Apple Mail ou eM Client.
- **Mot de passe changé ?** Si Claude répond qu'Exchange refuse l'adresse ou le mot de passe,
  allez dans **Paramètres → Extensions → Messagerie Exchange (OVH)** et saisissez le nouveau.
- **Grosses boîtes** : Claude travaille par lots (au plus 100 mails par opération) et lit les
  mails un par un. Sur des milliers de mails, procédez dossier par dossier.

## Mettre à jour

Quand une nouvelle version vous est envoyée, double-cliquez sur le nouveau fichier `.mcpb` :
il remplace l'ancien. Vos réglages sont normalement conservés ; sinon, ressaisissez-les.

## Désinstaller

**Paramètres → Extensions → Messagerie Exchange (OVH)** → **Désinstaller**. Le mot de passe
enregistré est supprimé avec l'extension.
