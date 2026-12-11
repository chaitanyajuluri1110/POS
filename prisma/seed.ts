import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL must be set to seed suppliers.");
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function main() {
  for (const name of ["Sandhya Silks", "Sri Divya Sarees"]) {
    await prisma.supplier.upsert({
      where: { name },
      update: { city: "Hyderabad", creditDays: 90 },
      create: { name, city: "Hyderabad", creditDays: 90 },
    });
  }
}

main()
  .catch((error: unknown) => {
    console.error("Supplier seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
