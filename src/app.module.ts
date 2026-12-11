// app.module.ts
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ZodExceptionFilter } from './common/filters/zod-exception.filter';
import { ThrottlerModule } from '@nestjs/throttler';
import { LimitePeticionesGuard } from './common/guards/limite-peticiones.guard';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { FabricantesModule } from './fabricantes/fabricantes.module';
import { ProveedoresModule } from './proveedores/proveedores.module';
import { ProductosModule } from './productos/productos.module';
import { LotesModule } from './lotes/lotes.module';
import { PlantillasModule } from './plantillas/plantillas.module';
import { EtiquetasModule } from './etiquetas/etiquetas.module';
import { UsuariosModule } from './usuario/usuarios.module';
import { CarpetasModule } from './carpetas/carpetas.module';
import { ClientesModule } from './clientes/clientes.module';
import { PedidosModule } from './pedidos/pedidos.module';
import { CotizacionesModule } from './cotizaciones/cotizaciones.module';
import { AusenciasModule } from './ausencias/ausencias.module';
import { NotificacionesModule } from './notificaciones/notificaciones.module';

@Module({
  imports: [
    ThrottlerModule.forRoot([
      {
        ttl: 60000,   // ventana de 1 minuto
        limit: 100,   // máx. 100 peticiones por IP en esa ventana
      },
    ]),
    ScheduleModule.forRoot(),
    PrismaModule,
    FabricantesModule,
    ProveedoresModule,
    ProductosModule,
    LotesModule,
    PlantillasModule,
    EtiquetasModule,
    UsuariosModule,
    CarpetasModule,
    ClientesModule,
    PedidosModule,
    CotizacionesModule,
    AusenciasModule,
    NotificacionesModule,
  ],
  // AppController expone GET /api/salud (monitoreo). Antes no estaba registrado y nunca se servía.
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      // Cuenta por la IP real del usuario también cuando el pedido llega por el proxy de Cloudflare.
      useClass: LimitePeticionesGuard,
    },
    // Un cuerpo que no cumple el esquema Zod responde 400 con el motivo, no 500.
    {
      provide: APP_FILTER,
      useClass: ZodExceptionFilter,
    },
  ],
})
export class AppModule {}