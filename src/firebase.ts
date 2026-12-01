import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getDatabase } from 'firebase/database'

const firebaseConfig = {
  apiKey: 'AIzaSyDyw3_r18PTahtBefv-jhpTzMnPN6AHrVo',
  authDomain: 'task-tracker-1dcea.firebaseapp.com',
  databaseURL: 'https://task-tracker-1dcea-default-rtdb.firebaseio.com',
  projectId: 'task-tracker-1dcea',
  storageBucket: 'task-tracker-1dcea.firebasestorage.app',
  messagingSenderId: '262944388915',
  appId: '1:262944388915:web:0c9066b099c5318fcfb046',
}

export const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)
export const db = getDatabase(app)
