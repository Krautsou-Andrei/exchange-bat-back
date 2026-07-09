import 'dotenv/config';
import { PrismaService } from '../src/prisma/prisma.service';
import { SecretCryptoService } from '../src/shared/services/secret-crypto.service';
import { ExchangeApiAccountsService } from '../src/exchange-api-accounts/exchange-api-accounts.service';

async function main() {
  const prisma = new PrismaService();
  const service = new ExchangeApiAccountsService(prisma, new SecretCryptoService());
  await prisma.$connect();
  const reports = await service.checkAllBalances();
  console.log(JSON.stringify(reports.find((item) => item.exchangeId === 'BYBIT'), null, 2));
  await prisma.$disconnect();
}
main().catch((error) => { console.error(error); process.exit(1); });
