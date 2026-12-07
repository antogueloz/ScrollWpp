// Tipos de dominio compartidos (DTO universal de catálogo, perfil de negocio, etc.)
export function parseTenant(row) {
    let bp = {};
    let tools = {};
    try {
        bp = JSON.parse(row.business_profile || '{}');
    }
    catch {
        /* perfil vacío */
    }
    try {
        tools = JSON.parse(row.enabled_tools || '{}');
    }
    catch {
        /* tools vacías */
    }
    return { ...row, business_profile: bp, enabled_tools: tools };
}
export function parseProforma(row) {
    let items = [];
    try {
        items = JSON.parse(row.items || '[]');
    }
    catch {
        /* items vacíos */
    }
    return { ...row, items };
}
