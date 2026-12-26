import "reflect-metadata";
import "dotenv/config";
import {
  Module,
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
  ParseUUIDPipe,
  Headers,
  ValidationPipe,
  HttpCode,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import {
  SwaggerModule,
  DocumentBuilder,
  ApiBearerAuth,
  ApiHeader,
  ApiProperty,
  ApiOperation,
} from "@nestjs/swagger";
import { JwtModule } from "@nestjs/jwt";
import { IsBoolean } from "class-validator";
import { Auth, Guard, Owner } from "./auth";
import { Payments, Order } from "./payments";
import { Db } from "./db";

class Decision {
  @ApiProperty({ example: true }) @IsBoolean() approved!: boolean;
}
@Controller()
class Health {
  constructor(private db: Db) {}
  @Get("health") async health() {
    await this.db.$queryRaw`SELECT 1`;
    return { status: "ok" };
  }
}
@ApiBearerAuth()
@UseGuards(Guard)
@Controller()
class Checkout {
  constructor(
    private db: Db,
    private payments: Payments,
  ) {}
  @Get("wallet") async wallet(@Owner() id: string) {
    const wallet = await this.db.wallet.findUniqueOrThrow({
      where: { id },
      select: { id: true, balance: true },
    });
    return { ...wallet, currency: "RUB" };
  }
  @Get("payments") list(@Owner() walletId: string) {
    return this.db.payment.findMany({
      where: { walletId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }
  @Post("payments")
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    example: "checkout-42",
  })
  create(
    @Owner() owner: string,
    @Headers("idempotency-key") key: string,
    @Body() order: Order,
  ) {
    return this.payments.create(owner, key, order);
  }
  @Get("payments/:id") get(
    @Owner() owner: string,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.payments.get(owner, id);
  }
  @ApiOperation({
    summary: "Sandbox only: simulate approval or decline for your payment",
  })
  @Post("payments/:id/simulate")
  @HttpCode(200)
  simulate(
    @Owner() owner: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: Decision,
  ) {
    return this.payments.settle(owner, id, body.approved);
  }
}
@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => {
        const secret = process.env.JWT_SECRET;
        if (!secret || secret.length < 32)
          throw new Error("Set JWT_SECRET to at least 32 characters");
        return {
          secret,
          signOptions: { expiresIn: "1h", algorithm: "HS256" as const },
        };
      },
    }),
  ],
  controllers: [Auth, Health, Checkout],
  providers: [Db, Payments, Guard],
})
class AppModule {}
export async function createApp() {
  const app = await NestFactory.create(AppModule, {
    abortOnError: false,
    logger: ["error", "warn"],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  const config = new DocumentBuilder()
    .setTitle("Ledger Pay")
    .setDescription(
      "Sandbox only. Amounts in kopecks. Register, authorize with the token, create a payment and simulate the result.",
    )
    .setVersion("1.0")
    .addBearerAuth()
    .build();
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, config));
  return app;
}
if (require.main === module)
  void createApp().then((app) => {
    app.enableShutdownHooks();
    return app.listen(3000, process.env.HOST || "127.0.0.1");
  });
