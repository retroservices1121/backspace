import 'fast-text-encoding';
import 'react-native-get-random-values';
import '@ethersproject/shims';
import structuredClone from '@ungap/structured-clone';
import { install } from 'react-native-quick-crypto';

globalThis.structuredClone ??= structuredClone;
install();

require('expo-router/entry');
