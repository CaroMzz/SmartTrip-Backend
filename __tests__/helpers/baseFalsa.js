// Cliente de PostgreSQL de mentira para probar los repositorios sin conectarse a Supabase.
// Cada regla es [expresión regular sobre el SQL, respuesta]; la respuesta puede ser un objeto
// { rows, rowCount }, una función (params, sql) => respuesta, o un Error para simular una falla.
// Las consultas que no coinciden con ninguna regla devuelven { rows: [], rowCount: 0 }.
const respuesta = (rows) => ({ rows, rowCount: rows.length });

const crearCliente = (reglas = []) => {
    const cliente = {
        consultas: [],
        query: jest.fn(async (sql, params) => {
            cliente.consultas.push({ sql, params });
            const regla = reglas.find(([patron]) => patron.test(sql));
            if (!regla) return respuesta([]);
            const valor = typeof regla[1] === "function" ? regla[1](params, sql) : regla[1];
            if (valor instanceof Error) throw valor;
            return valor;
        }),
        on: jest.fn(),
        off: jest.fn(),
        release: jest.fn()
    };
    cliente.ejecuto = (patron) => cliente.consultas.some(({ sql }) => patron.test(sql));
    return cliente;
};

module.exports = { crearCliente, respuesta };
