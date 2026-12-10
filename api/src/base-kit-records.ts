// Shared persistence for every newly manufactured Kawlink base KIT.
export function baseKitRecords(db:D1Database, id:string, modality:string, actor:string): D1PreparedStatement[] {
  return [
    db.prepare('INSERT INTO artifact_base_kits(artifact_id) VALUES (?)').bind(id),
    db.prepare('INSERT INTO artifact_inventory_classification(artifact_id,modality,created_by) VALUES (?,?,?)').bind(id,modality,actor),
    db.prepare("INSERT INTO artifact_inventory_events(artifact_id,action,actor,next_value) VALUES (?,'classified',?,?)").bind(id,actor,modality),
  ]
}

// MED retains its own physical identity and activation authority.
export function medicalBaseKitRecords(db:D1Database, id:string, actor:string): D1PreparedStatement[] {
  return [db.prepare('INSERT INTO medical_base_kits(medical_code_id,created_by) VALUES (?,?)').bind(id,actor)]
}
