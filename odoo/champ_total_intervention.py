# =====================================================================
# CHAMP CALCULE — total d'une intervention SAV
#
#   Modele  : x_service_apres_ventes
#   Champ   : x_studio_value   (« Valeur Total », monetaire, deja existant)
#   Studio  : cocher « Calcule » et coller le code ci-dessous
#   Depend de : x_ligne_produit.x_sous_total
#
# Pourquoi : aujourd'hui le total d'une intervention est TAPE A LA MAIN
# (`x_studio_montant_facture_garage`). Il est a 0 sur la quasi-totalite des
# fiches, et sur l'intervention 68 le montant de 90 000 a ete retape alors que
# les lignes le donnaient deja. Un total recopie n'est jamais fiable.
# =====================================================================

for record in self:
    record['x_studio_value'] = sum(
        record.x_ligne_produit.mapped('x_sous_total')
    )


# ---------------------------------------------------------------------
# POURQUOI x_studio_value ET NON x_studio_montant_facture_garage
#
# Le champ « Montant Facture Garage » porte deja deux valeurs saisies a la
# main :
#     intervention 68  ->  90 000   (ses lignes totalisent 90 000 : identique)
#     intervention 72  ->  55 000   (AUCUNE ligne : le calcul donnerait 0)
#
# Le rendre calcule ecraserait donc les 55 000 de l'intervention 72 par un 0.
# Deux chemins possibles, a toi de choisir :
#
#   a) saisir d'abord les lignes de l'intervention 72, verifier qu'elles
#      totalisent bien 55 000, PUIS rendre « Montant Facture Garage » calcule
#      et abandonner x_studio_value ;
#
#   b) mettre le calcul sur « Valeur Total » comme ci-dessus, et garder
#      « Montant Facture Garage » en lecture historique uniquement.
#
# L'option (a) est plus propre a terme — un seul champ de total. L'option (b)
# ne perd aucune donnee et peut etre faite tout de suite.
# ---------------------------------------------------------------------
