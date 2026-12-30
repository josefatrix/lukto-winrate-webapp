# Limpieza de LUKTO

Fecha: 2026-12-29. Rama: `limpieza-app`. José eligió qué dejar en un cuestionario; esto lo registra.

## Por qué

LUKTO tiene 22 partidos en 2026 y muchas funciones que casi nadie usa. Quitarlas deja a la vista lo
importante: el historial y la creación de partidos.

## Se queda

- Ranking, Partidos, Perfil, Lucato.
- Análisis completo: Equipos (duplas y tríos), Roles, Récords, Forma, Comparar.
- Crear partido: reparto automático, Armar con Lucato, Pizarra, copiar lista.
- Admin: Panel, Jugadores, Vincular, Historial de calificaciones, administradores, bloqueos y permisos.

## Se va

- Predicciones, con su ventana, sus avisos y sus estadísticas.
- LukCoins, con sus saldos y ajustes.
- XP y rangos (Oro, Diamante…).
- Votar (encuestas de armado) y la página `/vote/:pollId`.
- Capitanes.
- Exportar datos y Enviar anuncio.
- Código que ninguna pantalla usa: tienda, avatar 3D, pantalla Hoy y restos del rediseño de septiembre.

## Límites

- No se borra ningún dato de Firestore ni se cambian las reglas.
- Los partidos viejos conservan sus campos; los editados conservan `captains`.
- No se publica ni se hace commit sin que José lo pida.

## Enfoques considerados

- Ocultar con un interruptor: más rápido, pero deja el código que hoy estorba.
- Borrar el código en una rama (elegido): git permite recuperarlo.

## Después

Rediseño de Partidos, aprobado por José el 2026-12-29 ("refinalo y continua con el rediseño"):

- **Partidos:** una sola lista por año, sin pasar meses. Cada fila muestra fecha, marcador, cómo te fue y MVP; al tocarla se abre el detalle.
- **Poner resultado:** el admin suma los goles desde la tarjeta del partido. Solo se guardan los dos marcadores y el ganador.
- **Nuevo partido:** abre con fecha, hora, lugar y jugadores del último partido, y equipos ya armados. "Guardar y copiar lista" hace las dos cosas.
- **Tema:** se mantiene el diseño "Titanio y Azul Zafiro" hecho con Gemini; los ajustes van en `src/styles/matches.css`.
- **Editar un partido** ya no vuelve a abrir las calificaciones que un admin cerró.
