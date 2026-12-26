import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from "@nestjs/common";
import { Db } from "./db";
import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Min, Max, Matches, IsString, Length } from "class-validator";

export class Order {
  @ApiProperty({ description: "RUB in kopecks", example: 12500 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  amount!: number;
  @ApiProperty({ example: "order-42" })
  @IsString()
  @Length(1, 80)
  @Matches(/\S/)
  reference!: string;
}
export function checkReplay(saved: Order, input: Order) {
  if (saved.amount !== input.amount || saved.reference !== input.reference)
    throw new ConflictException(
      "Idempotency key already used with a different order",
    );
}
@Injectable()
export class Payments {
  constructor(private db: Db) {}
  async create(walletId: string, key: string, order: Order) {
    if (!/^[a-zA-Z0-9._:-]{1,96}$/.test(key || ""))
      throw new BadRequestException("Invalid Idempotency-Key");
    // PostgreSQL resolves concurrent inserts via the compound unique index.
    await this.db.payment.createMany({
      data: [{ ...order, walletId, key }],
      skipDuplicates: true,
    });
    const payment = await this.db.payment.findUniqueOrThrow({
      where: { walletId_key: { walletId, key } },
    });
    checkReplay(payment, order);
    return payment;
  }
  async get(walletId: string, id: string) {
    const payment = await this.db.payment.findFirst({
      where: { id, walletId },
    });
    if (!payment) throw new NotFoundException();
    return payment;
  }
  settle(walletId: string, id: string, approved: boolean) {
    return this.db.$transaction(async (tx) => {
      // Serialize retries for this payment. Different payments compete on the wallet UPDATE.
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "Payment" WHERE id = ${id}::uuid AND "walletId" = ${walletId}::uuid FOR UPDATE`;
      if (!locked.length) throw new NotFoundException();
      const payment = await tx.payment.findUniqueOrThrow({ where: { id } });
      if (payment.status !== "PENDING") return payment;
      const { amount } = payment;
      const paid =
        approved &&
        (
          await tx.wallet.updateMany({
            where: { id: walletId, balance: { gte: amount } },
            data: { balance: { decrement: amount } },
          })
        ).count === 1;
      if (paid) await tx.debit.create({ data: { paymentId: id, amount } });
      return tx.payment.update({
        where: { id },
        data: { status: paid ? "SUCCEEDED" : "FAILED", settledAt: new Date() },
      });
    });
  }
}
