# =====================================================================
# ACTION SERVEUR — « Creer la proforma garage »
#
#   Modele        : x_service_apres_ventes   (Service Apres-Ventes)
#   Type          : Executer du code Python
#   Disponible    : dans le menu Action de la fiche intervention
#
# Ce qu'elle fait, dans l'ordre :
#   1. verifie que la fiche est exploitable (chassis, lignes, pas de doublon)
#   2. tire un numero de la sequence `sale.order.reparation`  -> R000xx
#   3. cree le devis AVEC ce nom des la creation
#   4. recopie les lignes d'intervention
#   5. relie le devis et l'intervention dans les deux sens
#
# POURQUOI le numero est pose a la creation et non apres :
#   Creer un devis sans nom fait consommer un numero S00xxx a Odoo ; le
#   renommer ensuite en R000xx BRULE ce S00xxx pour toujours. C'est ainsi que
#   S00073, S00175, S00311 et S00543 avaient disparu de la vente de vehicules.
#   On passe donc `name` dans les valeurs de creation : aucune sequence de
#   vente n'est touchee.
#
# JAMAIS de max+1 : le numero vient TOUJOURS de next_by_code. Le compteur de
# la sequence est une source de verite independante du contenu des champs ;
# calculer soi-meme produit des doublons (incident FACT/MAT du 24/11/2026).
# =====================================================================

SEQUENCE_REPARATION = 'sale.order.reparation'

for fiche in records:

    # --- 1. Garde-fous -----------------------------------------------
    # Un seul devis par intervention : relancer l'action ne doit pas
    # consommer un second numero ni ecraser celui que le client detient.
    if fiche.x_studio_numero_proforma:
        raise UserError(
            "Cette intervention a deja la proforma %s.\n\n"
            "Pour en etablir une nouvelle, videz d'abord le champ "
            "« Numero Proforma » — en sachant que l'ancien numero restera "
            "perdu." % fiche.x_studio_numero_proforma.name
        )

    # Le chassis est la cle d'entree : client et vehicule en decoulent.
    lot = fiche.x_studio_numero_de_chassis
    if not lot:
        raise UserError(
            "Renseignez le numero de chassis avant d'etablir la proforma : "
            "c'est lui qui porte le client et le vehicule."
        )

    client = fiche.x_studio_client_associe or lot.x_studio_client_associ
    if not client:
        raise UserError(
            "Le chassis %s n'est rattache a aucun client dans Odoo.\n"
            "Corrigez le lot avant d'etablir la proforma." % lot.name
        )

    lignes = fiche.x_ligne_produit
    if not lignes:
        raise UserError(
            "Aucune ligne d'intervention : il n'y a rien a chiffrer.\n"
            "Ajoutez les pieces et les services dans l'onglet Interventions."
        )

    # --- 2. Le numero, depuis la sequence et elle seule ---------------
    numero = env['ir.sequence'].next_by_code(SEQUENCE_REPARATION)
    if not numero:
        raise UserError(
            "La sequence « %s » est introuvable ou inactive. "
            "Prevenez l'administrateur : ne saisissez pas de numero a la "
            "main." % SEQUENCE_REPARATION
        )

    # --- 3. Les lignes du devis --------------------------------------
    # On garde le prix PLEIN meme pour une intervention offerte, puis on
    # ramene le total a zero par une ligne Remise (etape 4). Mettre les
    # lignes a zero rendrait invisible, et pour toujours, ce que la
    # garantie coute reellement a Alpha Motors.
    lignes_devis = []
    total_plein = 0.0

    for ligne in lignes:
        if not ligne.x_produit:
            raise UserError(
                "Une ligne d'intervention n'a pas de produit : "
                "« %s ». Completez-la ou supprimez-la."
                % (ligne.x_description or ligne.x_name or 'sans libelle')
            )

        quantite = ligne.x_quantite or 0.0
        if quantite <= 0:
            # Une quantite a 0 donne un sous-total a 0 : la ligne serait
            # sur le document sans rien facturer. On s'arrete plutot que de
            # sortir une proforma silencieusement fausse.
            raise UserError(
                "La ligne « %s » a une quantite de %s.\n"
                "Corrigez la quantite avant d'etablir la proforma."
                % (ligne.x_produit.display_name, quantite)
            )

        prix = ligne.x_prix_unitaire or 0.0
        total_plein += quantite * prix

        libelle = ligne.x_description or ligne.x_produit.display_name
        if ligne.x_type_de_ligne:
            libelle = "[%s] %s" % (ligne.x_type_de_ligne, libelle)

        lignes_devis.append(Command.create({
            'product_id': ligne.x_produit.id,
            'name': libelle,
            'product_uom_qty': quantite,
            'price_unit': prix,
        }))

    # --- 4. L'intervention offerte ------------------------------------
    offerte = fiche.x_studio_offert or all(l.x_studio_offert for l in lignes)
    if offerte and total_plein > 0:
        remise = env['product.product'].search(
            [('name', '=', 'Remise')], limit=1
        )
        if not remise:
            raise UserError(
                "Intervention offerte, mais l'article « Remise » est "
                "introuvable : impossible de ramener le total a zero."
            )
        lignes_devis.append(Command.create({
            'product_id': remise.id,
            'name': "Intervention offerte (prise en charge Alpha Motors)",
            'product_uom_qty': 1,
            'price_unit': -total_plein,
        }))

    # --- 5. Creation du devis ----------------------------------------
    devis = env['sale.order'].create({
        'name': numero,
        'partner_id': client.id,
        'origin': "Intervention SAV #%s - chassis %s" % (fiche.id, lot.name),
        'x_studio_suivi_de_reparation': fiche.id,
        'order_line': lignes_devis,
    })

    # --- 6. Le lien retour -------------------------------------------
    # Sans ca, l'intervention et le devis s'ignorent : c'est exactement
    # l'etat constate le 07/12/2026, ou x_studio_numero_proforma etait vide
    # sur la totalite des fiches.
    fiche.write({'x_studio_numero_proforma': devis.id})

    fiche.message_post(
        body="Proforma garage <strong>%s</strong> etablie — %s ligne(s), "
             "total %s.%s" % (
                 numero,
                 len(lignes),
                 devis.amount_total,
                 " Intervention OFFERTE (remise de %s appliquee)."
                 % total_plein if offerte else "",
             )
    )

# On ouvre le dernier devis cree, pour pouvoir l'imprimer tout de suite.
action = {
    'type': 'ir.actions.act_window',
    'res_model': 'sale.order',
    'res_id': devis.id,
    'view_mode': 'form',
    'target': 'current',
}
