// The axios factory attaches the Backspace access token itself (refreshing
// it when needed), so callers no longer thread a token through this hook.
import axios from 'lib/axios';

export const useAxios = () => axios();
