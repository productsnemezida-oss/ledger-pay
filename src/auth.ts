import {
  Body,
  Controller,
  Post,
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  ConflictException,
  createParamDecorator,
  HttpCode,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { IsEmail, IsString, Length, MaxLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { Prisma } from "@prisma/client";
import { Db } from "./db";
const derive = promisify(scrypt);
export async function hashPassword(
  password: string,
  salt = randomBytes(16).toString("hex"),
) {
  const hash = (await derive(password, salt, 64)) as Buffer;
  return salt + ":" + hash.toString("hex");
}
class Credentials {
  @ApiProperty({ example: "reader@example.com" })
  @IsEmail()
  @MaxLength(254)
  email!: string;
  @ApiProperty({ minLength: 10, format: "password" })
  @IsString()
  @Length(10, 128)
  password!: string;
}
@Controller("auth")
export class Auth {
  constructor(
    private db: Db,
    private jwt: JwtService,
  ) {}
  @Post("register")
  async register(@Body() body: Credentials) {
    const passwordHash = await hashPassword(body.password);
    try {
      const { id } = await this.db.wallet.create({
        data: { email: body.email.toLowerCase(), passwordHash },
      });
      return { token: this.jwt.sign({ sub: id }) };
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002"
      )
        throw new ConflictException("Email already registered");
      throw e;
    }
  }
  @Post("login")
  @HttpCode(200)
  async login(@Body() body: Credentials) {
    const user = await this.db.wallet.findUnique({
      where: { email: body.email.toLowerCase() },
    });
    const actual = await hashPassword(
      body.password,
      user?.passwordHash.split(":")[0],
    );
    if (
      !user ||
      !timingSafeEqual(Buffer.from(actual), Buffer.from(user.passwordHash))
    )
      throw new UnauthorizedException();
    return { token: this.jwt.sign({ sub: user.id }) };
  }
}
@Injectable()
export class Guard implements CanActivate {
  constructor(private jwt: JwtService) {}
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    if (!token) throw new UnauthorizedException();
    try {
      req.walletId = this.jwt.verify(token, { algorithms: ["HS256"] }).sub;
      if (!req.walletId) throw new Error();
      return true;
    } catch {
      throw new UnauthorizedException();
    }
  }
}
export const Owner = createParamDecorator(
  (_, ctx: ExecutionContext): string =>
    ctx.switchToHttp().getRequest().walletId,
);
