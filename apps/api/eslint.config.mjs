import tseslint from 'typescript-eslint';

// reduce() sin valor inicial lanza TypeError con un arreglo vacío (S6959). Rige también en las pruebas.
const REDUCE_SIN_INICIAL = {
  selector: "CallExpression[arguments.length=1][callee.type='MemberExpression'][callee.property.name=/^(reduce|reduceRight)$/]",
  message:
    "reduce()/reduceRight() sin valor inicial lanza TypeError con un arreglo vacío (S6959): pasá el valor inicial como segundo argumento (new Decimal(0), 0, ''…); si el arreglo puede estar vacío, decidí qué devuelve.",
};

export default tseslint.config(
  {
    files: ['src/**/*.ts'],
    extends: [
      ...tseslint.configs.recommended,
    ],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: './tsconfig.json',
        sourceType: 'module',
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-require-imports': 'off',
      'no-restricted-syntax': ['error', REDUCE_SIN_INICIAL],
    },
  },
  {
    // Orden y azar: se rechazan en el lint local y en el job «Lint» antes de llegar a Sonar (S2871, S2245).
    // Las pruebas quedan fuera: ordenar listas de textos con sort() sin comparador es válido para compararlas.
    files: ['src/**/*.ts'],
    ignores: ['**/*.spec.ts', '**/*.testing.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[arguments.length=0][callee.type='MemberExpression'][callee.property.name=/^(sort|toSorted)$/]",
          message:
            'sort()/toSorted() sin comparador ordena como texto y depende del motor: pasá un comparador explícito (byCode o byId de common/compare.ts para textos e ids; (a, b) => a - b para números).',
        },
        {
          selector: "MemberExpression[object.name='Math'][property.name='random']",
          message: 'Math.random() no es aleatorio criptográfico: usá randomInt o randomUUID de node:crypto.',
        },
        REDUCE_SIN_INICIAL,
        {
          selector: "CallExpression[callee.property.name='slice'][arguments.0.value=0][arguments.1.value=10][callee.object.callee.property.name='toISOString'][callee.object.callee.object.type='NewExpression'][callee.object.callee.object.callee.name='Date'][callee.object.callee.object.arguments.length=0]",
          message: 'El «hoy» de negocio no se saca de new Date().toISOString() (es UTC y entre las 21:00 y las 24:00 de Buenos Aires da el día siguiente): usá todayIsoInAR de @realfy/shared.',
        },
        {
          selector: "MemberExpression[computed=true][property.value=0][object.callee.property.name='split'][object.arguments.0.value='T'][object.callee.object.callee.property.name='toISOString'][object.callee.object.callee.object.type='NewExpression'][object.callee.object.callee.object.callee.name='Date'][object.callee.object.callee.object.arguments.length=0]",
          message: 'El «hoy» de negocio no se saca de new Date().toISOString() (es UTC y entre las 21:00 y las 24:00 de Buenos Aires da el día siguiente): usá todayIsoInAR de @realfy/shared.',
        },
      ],
    },
  },
  {
    files: ['test/**/*.ts'],
    extends: [
      ...tseslint.configs.recommended,
    ],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        sourceType: 'module',
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-require-imports': 'off',
      'no-restricted-syntax': ['error', REDUCE_SIN_INICIAL],
    },
  },
  {
    ignores: ['dist/**', 'node_modules/**', 'jest.config.ts'],
  },
);
