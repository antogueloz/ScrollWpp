import { config } from '../src/config.js';
import { INITIAL_COMPANY, seedScrollCompany } from '../src/db/bootstrap.js';
import { getTenantBySlug } from '../src/services/tenants.service.js';
import { getCatalogMeta } from '../src/services/catalog.service.js';

async function main(): Promise<void> {
  await seedScrollCompany({ cleanResidual: true });
  const tenant = getTenantBySlug(INITIAL_COMPANY.slug)!;
  const meta = getCatalogMeta(tenant.id);

  // eslint-disable-next-line no-console
  console.log('\n=== PLATAFORMA LISTA ===');
  // eslint-disable-next-line no-console
  console.log(`Super Admin (/super-admin): ${config.superAdmin.email} / ${config.superAdmin.password}`);
  // eslint-disable-next-line no-console
  console.log(`Empresa activa (/panel):    ${INITIAL_COMPANY.email} (o slug "${INITIAL_COMPANY.slug}") / ${INITIAL_COMPANY.password}`);
  // eslint-disable-next-line no-console
  console.log(`Estado: ${tenant.status} | Plan: ${tenant.plan} | Productos: ${meta.items_count}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
